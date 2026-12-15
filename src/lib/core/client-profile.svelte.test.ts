// @vitest-environment happy-dom
import { flushSync } from 'svelte';
import { expect, test, vi } from 'vitest';

import type { CoreEvent } from '#src/generated/protocol';
import { CoreError } from '#src/transport';
import type { Transport } from '#src/transport';

import { createCoreClient } from './client.svelte.js';

vi.mock('#lib/observability/session-telemetry.js', () => ({ reportSessionFailure: vi.fn() }));
vi.mock('@sentry/sveltekit', () => ({}));

function fakeTransport() {
  const listeners = new Set<(event: CoreEvent) => void>();
  const call = vi.fn((method: string): Promise<unknown> =>
    Promise.resolve(method === 'session.list_accounts' ? [] : null)
  );
  const transport = {
    call,
    send: vi.fn(() => Promise.resolve({})),
    subscribe: (listener: (event: CoreEvent) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    subscribeCrash: () => () => {},
    subscribeStorageFailure: () => () => {},
    subscribeSuperseded: () => () => {},
    subscribeStall: () => () => {},
    setDebugLogs: vi.fn(),
    close: vi.fn(),
  } as unknown as Transport;
  return {
    transport,
    call,
    emit: (event: CoreEvent) => {
      for (const listener of listeners) listener(event);
    },
  };
}

test('a rendered profile loads after a short delay and follows later changes', async () => {
  vi.useFakeTimers();
  const fake = fakeTransport();
  const core = createCoreClient(() => fake.transport);
  fake.call
    .mockResolvedValueOnce({ display_name: 'old' })
    .mockResolvedValueOnce({ display_name: 'new' });
  const seen: (string | null | undefined)[] = [];
  const stop = $effect.root(() => {
    $effect(() => {
      seen.push(core.profile('@remote:example.org')?.display_name);
    });
  });
  try {
    flushSync();
    expect(fake.call).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(300);
    flushSync();
    expect(seen.at(-1)).toBe('old');

    fake.emit({
      type: 'profile_changed',
      room_id: '!room:example.org',
      user_id: '@remote:example.org',
      display_name: null,
      avatar_url: null,
    });
    await vi.advanceTimersByTimeAsync(500 + 300);
    flushSync();
    expect(seen.at(-1)).toBe('new');
  } finally {
    stop();
    core.stop();
    vi.useRealTimers();
  }
});

test('a profile nobody renders any more is never looked up', async () => {
  vi.useFakeTimers();
  const fake = fakeTransport();
  const core = createCoreClient(() => fake.transport);
  const stop = $effect.root(() => {
    $effect(() => {
      core.profile('@gone:example.org');
    });
  });
  try {
    flushSync();
    stop();
    await vi.advanceTimersByTimeAsync(1000);
    expect(fake.call).not.toHaveBeenCalled();
  } finally {
    core.stop();
    vi.useRealTimers();
  }
});

test('a rendered profile that failed to load is retried', async () => {
  vi.useFakeTimers();
  const fake = fakeTransport();
  const core = createCoreClient(() => fake.transport);
  fake.call
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ display_name: 'back' });
  let shown: string | null | undefined;
  const stop = $effect.root(() => {
    $effect(() => {
      shown = core.profile('@remote:example.org')?.display_name;
    });
  });
  try {
    flushSync();
    await vi.advanceTimersByTimeAsync(300);
    expect(fake.call).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(3000);
    flushSync();
    expect(shown).toBe('back');
  } finally {
    stop();
    core.stop();
    vi.useRealTimers();
  }
});

test('a rendered profile the server will not show is not retried', async () => {
  vi.useFakeTimers();
  const fake = fakeTransport();
  const core = createCoreClient(() => fake.transport);
  fake.call.mockRejectedValue(new CoreError({ code: 'not_found' }, 'user_profile'));
  const stop = $effect.root(() => {
    $effect(() => {
      core.profile('@hidden:example.org');
    });
  });
  try {
    flushSync();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fake.call).toHaveBeenCalledOnce();
  } finally {
    stop();
    core.stop();
    vi.useRealTimers();
  }
});
