// @vitest-environment happy-dom

import { flushSync, tick } from 'svelte';
import { expect, onTestFinished, test, vi } from 'vitest';

import { createCoreStub } from '#lib/core/__mocks__/context.js';
import type { CoreEvent, ImagePackView, PacksStateView } from '#src/generated/protocol';

import { roomPacks } from './room-packs.js';

type PacksCore = Parameters<typeof roomPacks>[0];

const ROOM = '!room:example.org';

function pack(id: string): ImagePackView {
  return { id, images: [] } as unknown as ImagePackView;
}

function setup(stored: ImagePackView[] = []) {
  const listeners = new Set<(event: CoreEvent) => void>();
  const core = createCoreStub({
    subscribeEvents: (listener: (event: CoreEvent) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    rpc: {
      packs: {
        subscribe: vi.fn(() =>
          Promise.resolve({ subscription: 1, packs: stored, state: 'stored' as const })
        ),
      },
      timeline: { unsubscribe: vi.fn(() => Promise.resolve(null)) },
    },
  });
  const shown: string[][] = [];
  const read = (roomId = ROOM) =>
    $effect.root(() => {
      const packs = $derived(
        roomPacks(core as unknown as PacksCore, roomId).packs.map(({ id }) => id)
      );
      $effect(() => {
        shown.push(packs);
      });
    });
  const push = (packs: ImagePackView[], state: PacksStateView = 'loaded') => {
    for (const listener of listeners)
      listener({ type: 'image_packs_view', subscription: 1, packs, state });
  };
  const packs = () => roomPacks(core, ROOM);
  return { core, packs, read, push, shown };
}

async function settle() {
  flushSync();
  await tick();
  await tick();
  flushSync();
}

test('shows the stored packs, then what the core pushes', async () => {
  const { read, push, shown } = setup([pack('stored')]);
  const stop = read();
  await settle();
  expect(shown.at(-1)).toEqual(['stored']);

  push([pack('stored'), pack('added')]);
  await settle();
  expect(shown.at(-1)).toEqual(['stored', 'added']);
  stop();
});

test('every reader of a room shares one subscription, closed a while after the last one', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const { core, read } = setup();
  const first = read();
  const second = read();
  await settle();
  expect(core.rpc.packs.subscribe).toHaveBeenCalledExactlyOnceWith({ room_id: ROOM });

  first();
  second();
  await settle();
  const third = read();
  await settle();
  vi.runAllTimers();
  expect(core.rpc.packs.subscribe).toHaveBeenCalledOnce();
  expect(core.rpc.timeline.unsubscribe).not.toHaveBeenCalled();

  third();
  await settle();
  vi.runAllTimers();
  expect(core.rpc.timeline.unsubscribe).toHaveBeenCalledExactlyOnceWith({ subscription: 1 });
});

test('the packs of every room are read again each time they are opened', async () => {
  const { core, read } = setup();
  const stop = read('');
  await settle();
  stop();
  await vi.waitFor(() => {
    expect(core.rpc.timeline.unsubscribe).toHaveBeenCalledOnce();
  });

  const again = read('');
  await settle();
  expect(core.rpc.packs.subscribe).toHaveBeenCalledTimes(2);
  again();
});

test('a reopened room keeps its last packs until the server has answered', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const { read, push, shown } = setup();
  const stop = read();
  await settle();
  push([pack('known')]);
  await settle();
  stop();
  await settle();
  vi.runAllTimers();
  shown.length = 0;

  const again = read();
  await settle();
  expect(shown).toEqual([['known']]);

  push([]);
  await settle();
  expect(shown.at(-1)).toEqual([]);
  again();
});

test('a failed read keeps the packs and is made again on request', async () => {
  const { core, packs, read, push, shown } = setup();
  const stop = read();
  await settle();
  push([pack('known')]);
  packs().retry();
  expect(core.rpc.packs.subscribe).toHaveBeenCalledOnce();

  push([], 'failed');
  await settle();
  expect(shown.at(-1)).toEqual(['known']);

  packs().retry();
  await settle();
  expect(core.rpc.packs.subscribe).toHaveBeenCalledTimes(2);
  expect(core.rpc.timeline.unsubscribe).toHaveBeenCalledOnce();
  stop();
});

test('sessions and rooms do not share packs', async () => {
  const { core, read } = setup();
  const stops = [read(), read('!other:example.org'), read('')];
  await settle();
  core.accountRevision += 1;
  stops.push(read());
  await settle();

  expect(core.rpc.packs.subscribe.mock.calls.map(([params]) => params.room_id)).toEqual([
    ROOM,
    '!other:example.org',
    null,
    ROOM,
  ]);
  for (const stop of stops) stop();
});
