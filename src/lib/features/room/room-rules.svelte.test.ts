// @vitest-environment happy-dom

import { flushSync } from 'svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { CoreEvent, RoomRulesView } from '#src/generated/protocol';

import { RoomRules } from './room-rules.svelte';

let spaces = 0;

function view(overrides: Partial<RoomRulesView> = {}): RoomRulesView {
  return {
    source_room_id: `!space${spaces}:example.org`,
    html: 'Be kind',
    version: 2,
    require_acceptance: true,
    accepted: false,
    updated_at: null,
    ...overrides,
  };
}

// Dismissals outlive a store, so each test reads the rules of its own space.
beforeEach(() => {
  spaces += 1;
});

const SUBSCRIPTION = 4;

function setup(opened: RoomRulesView | null, { room = '!room:example.org' } = {}) {
  let emit!: (event: CoreEvent) => void;
  const subscribeRules = vi.fn(() =>
    Promise.resolve({ subscription: SUBSCRIPTION, rules: opened, failed: false })
  );
  const acceptRules = vi.fn().mockResolvedValue(null);
  const core = {
    rpc: {
      room_state: { subscribeRules, acceptRules },
      timeline: { unsubscribe: vi.fn(() => Promise.resolve()) },
    },
    subscribeEvents: (listener: (event: CoreEvent) => void) => {
      emit = listener;
      return () => {};
    },
  };
  let target = $state(room);
  const store = new RoomRules(core.rpc);
  const cleanup = $effect.root(() => {
    store.follow(core as never, () => target);
  });
  flushSync();
  return {
    store,
    subscribeRules,
    acceptRules,
    cleanup,
    push: (rules: RoomRulesView | null) => {
      emit({ type: 'room_rules_view', subscription: SUBSCRIPTION, rules, failed: false });
    },
    switchTo: (next: string) => {
      target = next;
      flushSync();
    },
    settled: () =>
      vi.waitFor(() => {
        expect(subscribeRules).toHaveBeenCalled();
      }),
  };
}

async function opened(first: RoomRulesView | null) {
  const f = setup(first);
  await f.settled();
  await Promise.resolve();
  await Promise.resolve();
  return f;
}

describe('RoomRules', () => {
  it('locks the room only for unaccepted rules that require acceptance', async () => {
    const cases = [view(), view({ accepted: true }), view({ require_acceptance: false }), null];
    const locked = [];
    for (const next of cases) {
      const f = await opened(next);
      locked.push(f.store.blocking);
      f.cleanup();
    }

    expect(locked).toEqual([true, false, false, false]);
  });

  it('records acceptance on the room the rules come from and unlocks when the core says so', async () => {
    const f = await opened(view());

    const accepting = f.store.accept();
    await accepting;
    expect(f.acceptRules).toHaveBeenCalledWith({ room_id: view().source_room_id, version: 2 });
    expect(f.store.accepting).toBe(true);

    f.push(view({ accepted: true }));

    expect(f.store.blocking).toBe(false);
    expect(f.store.accepting).toBe(false);
    expect(f.store.visible).toBe(false);
  });

  it('keeps the rules as read when they change under the reader, and accepts nothing until reviewed', async () => {
    const f = await opened(view());
    f.store.open = true;

    f.push(view({ version: 3, html: 'Be kinder' }));

    expect(f.store.shown?.html).toBe('Be kind');
    expect(f.store.stale).toBe(true);
    await f.store.accept();
    expect(f.acceptRules).not.toHaveBeenCalled();

    f.store.review();
    expect(f.store.shown?.html).toBe('Be kinder');
    await f.store.accept();
    expect(f.acceptRules).toHaveBeenCalledWith({ room_id: view().source_room_id, version: 3 });
  });

  it('says so when the rules on screen are removed, instead of closing', async () => {
    const f = await opened(view());

    f.push(null);

    expect(f.store.visible).toBe(true);
    expect(f.store.removed).toBe(true);
    expect(f.store.blocking).toBe(false);
    await f.store.accept();
    expect(f.acceptRules).not.toHaveBeenCalled();

    f.store.dismiss();
    expect(f.store.visible).toBe(false);
    expect(f.store.shown).toBeNull();
  });

  it('follows the latest rules while nothing is on screen', async () => {
    const f = await opened(view({ accepted: true }));

    f.push(view({ accepted: true, version: 3, html: 'Be kinder' }));

    expect(f.store.shown?.html).toBe('Be kinder');
    expect(f.store.stale).toBe(false);
  });

  it('prompts once per session for a version, across the rooms that share the rules', async () => {
    const f = await opened(view());
    expect(f.store.prompting).toBe(true);

    f.store.dismiss();
    expect(f.store.visible).toBe(false);
    expect(f.store.blocking).toBe(true);

    f.push(view({ version: 3 }));
    expect(f.store.prompting).toBe(true);
  });

  it('opens on demand after a dismissal', async () => {
    const f = await opened(view());
    f.store.dismiss();

    f.store.open = true;

    expect(f.store.visible).toBe(true);
  });

  it('lets the reader accept rules that changed while an acceptance was on its way', async () => {
    const f = await opened(view());
    await f.store.accept();

    f.push(view({ version: 3, html: 'Be kinder' }));
    f.store.review();

    expect(f.store.accepting).toBe(false);
  });

  it('lets the reader accept the rules of another room after leaving one mid-acceptance', async () => {
    const f = await opened(view());
    await f.store.accept();
    expect(f.store.accepting).toBe(true);

    f.switchTo('!other:example.org');

    expect(f.store.accepting).toBe(false);
  });

  it('forgets the rules of the room it leaves', async () => {
    const f = await opened(view());

    f.switchTo('!other:example.org');

    expect(f.store.view).toBeNull();
    expect(f.store.shown).toBeNull();
  });
});
