// @vitest-environment happy-dom

import { flushSync } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';

import type { CallLifecycle } from './call-session.svelte.js';

const system = vi.hoisted(() => ({
  end: vi.fn((_callId: string) => Promise.resolve(true)),
  fulfill: vi.fn((_uuid: string) => Promise.resolve()),
}));

vi.mock('#lib/platform/calls.js', () => ({
  endSystemCall: system.end,
  fulfillSystemAnswer: system.fulfill,
}));

import { SystemCalls } from './system-calls.svelte.js';

function harness() {
  const leave = vi.fn(() => {
    session.roomId = null;
    session.lifecycle = 'idle';
    return Promise.resolve();
  });
  const session = $state<{
    lifecycle: CallLifecycle;
    roomId: string | null;
    leave: () => Promise<void>;
  }>({
    lifecycle: 'idle',
    roomId: null,
    leave,
  });
  const calls = new SystemCalls(session);
  const stop = $effect.root(() => {
    calls.track();
  });
  flushSync();
  const join = () => {
    session.roomId = '!a:x';
    session.lifecycle = 'active';
    return Promise.resolve();
  };
  return { session, calls, stop, join, leave };
}

let stop: (() => void) | undefined;

afterEach(() => {
  stop?.();
  stop = undefined;
  vi.clearAllMocks();
});

test('ends an answered call when the session leaves its room', async () => {
  const h = harness();
  stop = h.stop;
  await h.calls.answer('uuid-1', 'uuid-1', '!a:x', h.join);
  flushSync();

  expect(system.fulfill).toHaveBeenCalledWith('uuid-1');
  expect(system.end).not.toHaveBeenCalled();

  h.session.roomId = null;
  h.session.lifecycle = 'idle';
  flushSync();

  expect(system.end).toHaveBeenCalledOnce();
  expect(system.end).toHaveBeenCalledWith('uuid-1');
});

test('a call ended by the system while it is still joining is left', async () => {
  const h = harness();
  stop = h.stop;
  let finish!: () => void;
  const answering = h.calls.answer('uuid-1', 'uuid-1', '!a:x', () => {
    h.session.roomId = '!a:x';
    h.session.lifecycle = 'joining';
    return new Promise<void>((resolve) => {
      finish = resolve;
    });
  });

  h.calls.ended('uuid-2');
  expect(h.leave).not.toHaveBeenCalled();
  h.calls.ended('uuid-1');
  expect(h.leave).toHaveBeenCalledOnce();
  finish();
  await answering;
});

test('a system end leaves another room joined since alone', async () => {
  const h = harness();
  stop = h.stop;
  await h.calls.answer('uuid-1', 'uuid-1', '!a:x', h.join);
  h.session.roomId = '!b:x';

  h.calls.ended('uuid-1');

  expect(h.leave).not.toHaveBeenCalled();
});

test('ends an answered call when the session fails', async () => {
  const h = harness();
  stop = h.stop;
  await h.calls.answer('uuid-1', 'uuid-1', '!a:x', h.join);
  flushSync();

  h.session.lifecycle = 'failed';
  flushSync();

  expect(system.end).toHaveBeenCalledWith('uuid-1');
});

test('fulfills the answer even when joining fails', async () => {
  const h = harness();
  stop = h.stop;
  vi.spyOn(console, 'debug').mockImplementation(() => {});

  await h.calls.answer('uuid-1', 'uuid-1', '!a:x', () => Promise.reject(new Error('busy')));
  flushSync();

  expect(system.fulfill).toHaveBeenCalledWith('uuid-1');
  expect(system.end).not.toHaveBeenCalled();
});
