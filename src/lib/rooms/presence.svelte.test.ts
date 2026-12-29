import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { CoreEvent } from '#src/generated/protocol';
import type { CoreClient } from '#lib/core/client.svelte.js';

import { PresenceStore } from './presence.svelte.js';

function harness() {
  const listeners = new Set<(event: CoreEvent) => void>();
  const fetchPresence = vi.fn(() => Promise.resolve(null));
  const client = {
    subscribeEvents: (listener: (event: CoreEvent) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    rpc: { account: { fetchPresence } },
  } as unknown as CoreClient;

  return {
    client,
    fetchPresence,
    emit: (event: CoreEvent) => {
      listeners.forEach((listener) => {
        listener(event);
      });
    },
    listenerCount: () => listeners.size,
  };
}

const presenceEvent = (overrides: Partial<Record<string, unknown>> = {}): CoreEvent => ({
  type: 'presence',
  user_id: '@bob:example.org',
  presence: 'online',
  status_message: null,
  last_active_ago: null,
  ...overrides,
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-08-28T12:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

test('a presence event becomes readable by user id', () => {
  const { client, emit } = harness();
  const store = new PresenceStore();
  store.start(client);

  emit(presenceEvent({ presence: 'unavailable', status_message: 'In a meeting' }));

  const entry = store.get('@bob:example.org');
  expect(entry?.presence).toBe('unavailable');
  expect(entry?.statusMessage).toBe('In a meeting');
});

test('users with no entry are fetched once, in one batch', async () => {
  const { client, fetchPresence, emit } = harness();
  const store = new PresenceStore();
  store.start(client);

  store.get('@bob:example.org');
  store.get('@carol:example.org');
  store.get('@bob:example.org');
  await vi.advanceTimersByTimeAsync(100);

  expect(fetchPresence).toHaveBeenCalledExactlyOnceWith({
    user_ids: ['@bob:example.org', '@carol:example.org'],
  });

  emit(presenceEvent());
  store.get('@bob:example.org');
  await vi.advanceTimersByTimeAsync(100);
  expect(fetchPresence).toHaveBeenCalledOnce();
});

test('a user the poll already reported is never fetched', async () => {
  const { client, fetchPresence, emit } = harness();
  const store = new PresenceStore();
  store.start(client);

  emit(presenceEvent());
  store.get('@bob:example.org');
  await vi.advanceTimersByTimeAsync(100);

  expect(fetchPresence).not.toHaveBeenCalled();
});
