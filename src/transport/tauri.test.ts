import { afterEach, expect, test, vi } from 'vitest';

const invoke = vi.fn();

vi.mock('@tauri-apps/api/core', () => ({
  invoke,
  isTauri: () => false,
  Channel: class {
    onmessage: ((events: unknown) => void) | null = null;
  },
}));
vi.mock('#lib/platform/session-storage.js', () => ({ resetWebStorage: () => Promise.resolve() }));
const captureException = vi.fn();
vi.mock('@sentry/sveltekit', () => ({ captureException }));

const { createTauriTransport } = await import('./tauri');

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test('a throwing listener neither escapes the channel nor stops the batch', () => {
  invoke.mockResolvedValue(undefined);
  const transport = createTauriTransport();
  const subscribed = invoke.mock.calls.findLast(([command]) => command === 'subscribe_events');
  if (!subscribed) throw new Error('the transport did not subscribe to events');
  const { channel } = subscribed[1] as {
    channel: { onmessage: ((events: unknown) => void) | null };
  };

  vi.spyOn(console, 'error').mockImplementation(() => {});
  const seen: string[] = [];
  transport.subscribe(() => {
    throw new Error('listener exploded');
  });
  transport.subscribe((event) => {
    seen.push(event.type);
  });

  const batch = [{ type: 'sync_state' }, { type: 'sync_state' }];
  expect(() => channel.onmessage?.(batch)).not.toThrow();
  expect(seen).toEqual(['sync_state', 'sync_state']);
  expect(captureException).toHaveBeenCalledTimes(2);
});

test.each([
  ['answers', true, []],
  ['stays silent', false, [true]],
])('a slow command with a core that %s reports the right stall state', async (_, answers, seen) => {
  vi.useFakeTimers();
  invoke.mockImplementation((command: string, args?: { method?: string }) => {
    if (command !== 'call') return Promise.resolve(undefined);
    if (args?.method === 'session.sync_status' && answers) return Promise.resolve('live');
    return new Promise(() => {});
  });
  const transport = createTauriTransport();
  const stalls: boolean[] = [];
  transport.subscribeStall((stalled) => stalls.push(stalled));

  void transport.call('members.list', { room_id: '!r:example.org' });
  await vi.advanceTimersByTimeAsync(23_000);

  expect(stalls).toEqual(seen);
  transport.close();
});
