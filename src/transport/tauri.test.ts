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

function headersOf(call: unknown[]): Record<string, string> {
  const options = call[2] as { headers: Record<string, string> };
  return options.headers;
}

test.each([undefined, false, true])(
  'passes background=%s for media downloads',
  async (background) => {
    invoke.mockResolvedValue(new Uint8Array([7]).buffer);
    const transport = createTauriTransport();
    await expect(
      transport.fetchMedia('mxc://example.org/emote', 0, 0, background)
    ).resolves.toEqual(new Uint8Array([7]));
    expect(invoke).toHaveBeenCalledWith('fetch_media', {
      source: 'mxc://example.org/emote',
      width: 0,
      height: 0,
      background: background ?? false,
    });
  }
);

test('sends an RTC frame as raw bytes with the session in a header', async () => {
  invoke.mockResolvedValue(new Uint8Array([3]).buffer);
  const transport = createTauriTransport();
  const frame = new Uint8Array([1, 2]);

  await expect(transport.rtcData('session id', frame)).resolves.toEqual(new Uint8Array([3]));
  const call = invoke.mock.calls.at(-1) ?? [];
  expect(call[0]).toBe('rtc_data');
  expect(call[1]).toBe(frame);
  expect(headersOf(call)).toEqual({ session: 'session%20id' });
});

test('percent-encodes the attachment request header', async () => {
  invoke.mockResolvedValue(undefined);
  const transport = createTauriTransport();

  await transport.sendAttachment({
    roomId: '!room:example.org',
    filename: 'été 😂.png',
    mime: 'image/png',
    bytes: new Uint8Array([1, 2, 3]),
    caption: 'Next works well :3 😂',
    formattedCaption: '<a href="https://matrix.to/#/@one:example.org">One</a> 😂',
    mentions: ['@one:example.org'],
    mentionsRoom: true,
    inReplyTo: null,
    info: null,
    threadRoot: null,
    spoiler: true,
    alt: 'Un chat endormi',
  });

  const headers = headersOf(invoke.mock.calls.at(-1) ?? []);
  expect(JSON.parse(decodeURIComponent(headers.request))).toMatchObject({
    filename: 'été 😂.png',
    caption: 'Next works well :3 😂',
    formatted_caption: '<a href="https://matrix.to/#/@one:example.org">One</a> 😂',
    mentions: ['@one:example.org'],
    mentions_room: true,
    spoiler: true,
    alt: 'Un chat endormi',
  });
  for (const value of Object.values(headers)) {
    expect(value).toMatch(/^[ -~]*$/);
  }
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

test('a cache reset goes through the core and still resolves when the core fails it', async () => {
  invoke.mockImplementation((command: string) =>
    command === 'call' ? Promise.reject(new Error('failed')) : Promise.resolve(undefined)
  );
  vi.spyOn(console, 'error').mockImplementation(() => {});
  captureException.mockClear();
  const transport = createTauriTransport();

  await expect(transport.resetCaches(['a1'])).resolves.toBeUndefined();

  expect(invoke).toHaveBeenCalledWith('call', {
    method: 'session.reset_local_cache',
    params: {},
  });
  expect(captureException).toHaveBeenCalledTimes(1);
});

test.each(['attachment', 'gallery'])('carries %s thumbnails as binary', async (kind) => {
  invoke.mockResolvedValue(undefined);
  const transport = createTauriTransport();
  const attachment = {
    filename: 'video.mp4',
    mime: 'video/mp4',
    bytes: new Uint8Array([1, 2]),
    thumbnail: { bytes: new Uint8Array([255, 216, 255]), width: 800, height: 450 },
  };
  if (kind === 'attachment') {
    await transport.sendAttachment({ roomId: '!room:example.org', ...attachment });
  } else {
    await transport.sendGallery({
      roomId: '!room:example.org',
      attachments: [attachment, attachment],
    });
  }
  const call = invoke.mock.calls.at(-1) ?? [];
  expect(call[0]).toBe(kind === 'attachment' ? 'send_attachment' : 'send_gallery');
  const bytes = call[1] as Uint8Array;
  const header = new DataView(bytes.buffer);
  expect(header.getBigUint64(0, true)).toBe(2n);
  expect(header.getBigUint64(8, true)).toBe(3n);
  expect(bytes.slice(24, 29)).toEqual(new Uint8Array([1, 2, 255, 216, 255]));
  expect(decodeURIComponent(headersOf(call).request)).not.toContain('bytes');
  if (kind === 'gallery') expect(bytes.slice(29)).toEqual(bytes.slice(0, 29));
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
