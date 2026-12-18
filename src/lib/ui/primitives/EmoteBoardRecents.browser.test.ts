import { tick } from 'svelte';
import { expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

vi.mock('#lib/core/context.js', async () => {
  const mock = await import('#lib/core/__mocks__/context.js');
  return { useCoreClient: () => mock.core, provideCoreClient: vi.fn() };
});
vi.mock('#lib/emoji/load-packs.js', () => ({
  isPackChange: () => false,
  loadPacks: (
    _commands: unknown,
    _roomId: string,
    apply: (loaded: unknown[]) => void
  ): Promise<boolean> => {
    apply([]);
    return Promise.resolve(true);
  },
}));

import type { CoreEvent } from '#src/generated/protocol';
import { core } from '#lib/core/__mocks__/context.js';

import EmoteBoard from './EmoteBoard.svelte';

async function mountBoard() {
  await page.viewport(1280, 900);
  Object.assign(core, { fetchMedia: vi.fn().mockResolvedValue(new Uint8Array()) });
  core.rpc.messages.frequentReactions.mockResolvedValue([
    'mxc://example.test/partyparrot',
    'this is a long text reaction',
    '🔥',
  ]);
  const screen = await render(EmoteBoard, {
    roomId: '!room:example.test',
    unicode: true,
    onPick: vi.fn(),
  });
  await expect.poll(() => document.querySelector('.grid-scroller')).not.toBeNull();
  return screen;
}

test('unicode emoji in the board are not clipped', async () => {
  await mountBoard();
  const glyph = document.querySelector<HTMLElement>('.unicode-text');
  if (!glyph) throw new Error('no unicode glyph is rendered');

  expect(glyph.scrollHeight).toBeLessThanOrEqual(glyph.clientHeight);
});

test('frequently used keeps custom emotes and text reactions inside their cells', async () => {
  const screen = await mountBoard();
  const recents = () => [
    ...document.querySelectorAll<HTMLElement>('[data-section="recent"] [role="gridcell"]'),
  ];
  await expect.poll(() => recents().length).toBeGreaterThan(0);

  expect(recents()[0]?.querySelector('.unicode-text')?.textContent).toBe(
    'this is a long text reaction'
  );
  expect(recents().filter((cell) => cell.scrollWidth > cell.clientWidth + 1)).toHaveLength(0);

  await screen
    .getByRole('navigation', { name: 'Packs' })
    .getByRole('button', { name: 'Smileys and people' })
    .click();
  await expect
    .poll(() => document.querySelector('[data-section="people"] .unicode-text'))
    .not.toBeNull();
  const clipped = [
    ...document.querySelectorAll<HTMLElement>('[data-section="people"] .unicode-text'),
  ].filter((glyph) => glyph.scrollWidth > glyph.clientWidth + 1);
  expect(clipped).toHaveLength(0);
});

test('frequently used keeps its order while the board is open', async () => {
  const listeners: ((event: CoreEvent) => void)[] = [];
  core.subscribeEvents.mockImplementation((listener) => {
    listeners.push(listener);
    return () => {};
  });
  await mountBoard();
  const recents = () =>
    [...document.querySelectorAll<HTMLElement>('[data-section="recent"] [role="gridcell"]')].map(
      (cell) => cell.getAttribute('aria-label')
    );
  await expect.poll(() => recents().length).toBeGreaterThan(1);
  const shown = recents();
  const loads = core.rpc.messages.frequentReactions.mock.calls.length;

  core.rpc.messages.frequentReactions.mockResolvedValue([
    '🔥',
    'this is a long text reaction',
    'mxc://example.test/partyparrot',
  ]);
  for (const listener of listeners) {
    listener({ type: 'account_data_changed', event_type: 'm.recent_emoji' });
  }
  await expect
    .poll(() => core.rpc.messages.frequentReactions.mock.calls.length)
    .toBeGreaterThan(loads);
  await core.rpc.messages.frequentReactions.mock.results.at(-1)?.value;
  await tick();

  expect(recents()).toEqual(shown);
  core.subscribeEvents.mockImplementation(() => () => {});
});
