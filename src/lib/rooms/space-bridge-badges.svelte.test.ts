// @vitest-environment happy-dom

import { flushSync } from 'svelte';
import { expect, it, vi } from 'vitest';

import type { CoreEvent } from '#src/generated/protocol';

import { SpaceBridgeBadges } from './space-bridge-badges.svelte.js';

const SUBSCRIPTION = 7;

function setup(hidden: boolean) {
  let emit: (event: CoreEvent) => void = () => {};
  const unsubscribe = vi.fn(() => Promise.resolve());
  const subscribeBridgeBadges = vi.fn(() =>
    Promise.resolve({ subscription: SUBSCRIPTION, hidden })
  );
  const core = {
    rpc: {
      room_state: { subscribeBridgeBadges },
      timeline: { unsubscribe },
    },
    subscribeEvents: (listener: (event: CoreEvent) => void) => {
      emit = listener;
      return () => {};
    },
  };
  let target = $state<string | null>('!space:example.org');
  const badges = new SpaceBridgeBadges();
  const cleanup = $effect.root(() => {
    badges.follow(core as never, () => target);
  });
  flushSync();
  return {
    badges,
    subscribeBridgeBadges,
    unsubscribe,
    cleanup,
    push: (next: boolean) => {
      emit({ type: 'space_bridge_badges_view', subscription: SUBSCRIPTION, hidden: next });
    },
    switchTo: (next: string | null) => {
      target = next;
      flushSync();
    },
  };
}

async function opened(hidden: boolean) {
  const f = setup(hidden);
  await vi.waitFor(() => {
    expect(f.subscribeBridgeBadges).toHaveBeenCalled();
  });
  await Promise.resolve();
  await Promise.resolve();
  return f;
}

it('starts from the setting the core returns', async () => {
  const f = await opened(true);

  expect(f.badges.hidden).toBe(true);
  f.cleanup();
});

it('follows what the core pushes', async () => {
  const f = await opened(false);

  f.push(true);
  expect(f.badges.hidden).toBe(true);
  f.push(false);
  expect(f.badges.hidden).toBe(false);
  f.cleanup();
});

it('closes the view and resets when the space changes away', async () => {
  const f = await opened(true);

  f.switchTo(null);

  expect(f.badges.hidden).toBe(false);
  expect(f.unsubscribe).toHaveBeenCalledWith({ subscription: SUBSCRIPTION });
  expect(f.subscribeBridgeBadges).toHaveBeenCalledTimes(1);
  f.cleanup();
});
