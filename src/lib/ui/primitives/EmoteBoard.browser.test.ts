import { afterEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

import type { ImagePackView } from '#src/generated/protocol';

vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));
vi.mock('#lib/platform/overlay-back.svelte.js', () => ({ holdOverlayBack: () => {} }));
vi.mock('#lib/core/context.js', async () => {
  const mock = await import('#lib/core/__mocks__/context.js');
  return { useCoreClient: () => mock.core, provideCoreClient: vi.fn() };
});

const packIds = [
  'alpha',
  'beta',
  'gamma',
  ...Array.from({ length: 29 }, (_, index) => `pack-${String(index + 3)}`),
];

const packs: ImagePackView[] = packIds.map((id, packIndex) => ({
  id,
  origin: 'room',
  room_id: '!room:example.test',
  name: id,
  avatar_url: null,
  declared_name: null,
  declared_avatar_url: null,
  stable_event: false,
  legacy_event: false,
  attribution: null,
  usage: ['emoticon', 'sticker'],
  images: Array.from({ length: packIndex === 31 ? 60 : 80 }, (_, index) => ({
    shortcode: `${id}${String(index)}`,
    url: `mxc://example.test/${id}${String(index)}`,
    body: null,
    usage: ['emoticon', 'sticker'],
    info: null,
    source_pack: null,
  })),
}));

let activePacks: ImagePackView[] = packs;

vi.mock('#lib/emoji/load-packs.js', () => ({
  isPackChange: () => false,
  loadPacks: (
    _commands: unknown,
    _roomId: string,
    apply: (loaded: ImagePackView[]) => void
  ): Promise<boolean> => {
    apply(activePacks);
    return Promise.resolve(true);
  },
}));

import { core } from '#lib/core/__mocks__/context.js';
import { expectScrollsInsideFrame } from '#lib/test-support/dialog-scroll.js';

import EmoteBoard from './EmoteBoard.svelte';
import SheetHarness from './EmoteBoardSheetHarness.test.svelte';

afterEach(async () => {
  activePacks = packs;
  await page.viewport(414, 800);
});

async function mountBoard(props: { tab?: 'emoticon' | 'sticker'; unicode?: boolean } = {}) {
  await page.viewport(1280, 900);
  Object.assign(core, { fetchMedia: vi.fn().mockResolvedValue(new Uint8Array()) });
  const screen = await render(EmoteBoard, {
    roomId: '!room:example.test',
    unicode: true,
    onPick: vi.fn(),
    ...props,
  });
  const list = () => {
    const node = document.querySelector<HTMLElement>('.grid-scroller');
    if (!node) throw new Error('the board list is not rendered');
    return node;
  };
  await expect.poll(() => document.querySelector('.grid-scroller')).not.toBeNull();
  return { screen, list };
}

test('search lists matches from the top and stays inside the board', async () => {
  const { screen, list } = await mountBoard();
  list().scrollTop = 2000;

  await userEvent.fill(screen.getByRole('searchbox').element(), 'beta7');
  await expect.element(screen.getByRole('button', { name: ':beta7:', exact: true })).toBeVisible();
  await expect.element(screen.getByRole('button', { name: ':beta70:' })).toBeVisible();
  expect(screen.getByRole('button', { name: ':alpha7:' }).elements()).toHaveLength(0);
  expect(list().scrollTop).toBe(0);

  const grids = document.querySelector('.grids')?.getBoundingClientRect();
  const listBox = list().getBoundingClientRect();
  if (!grids) throw new Error('the board has no grids');
  expect(listBox.y + listBox.height).toBeLessThanOrEqual(grids.y + grids.height + 1);
});

test('a pack jump lands on its header and repeats after scrolling away', async () => {
  const { screen, list } = await mountBoard();
  const jump = screen.getByRole('navigation', { name: 'Packs' }).getByRole('button', {
    name: /gamma/,
  });
  const header = screen.getByRole('heading', { name: /gamma/ });

  await userEvent.click(jump);
  await expect.element(header).toBeVisible();
  const landed = list().scrollTop;

  list().scrollTop = 0;
  await userEvent.click(jump);
  await expect.element(header).toBeVisible();
  await expect.poll(() => Math.abs(list().scrollTop - landed)).toBeLessThan(5);
});

test('arrow keys move focus through unicode rows that are not mounted yet', async () => {
  const { screen, list } = await mountBoard();
  await userEvent.click(
    screen.getByRole('navigation', { name: 'Packs' }).getByRole('button', {
      name: 'Smileys and people',
    })
  );
  const cell = () => document.querySelector<HTMLElement>('[data-section="people"] [data-cell="0"]');
  await expect.poll(cell).not.toBeNull();

  cell()?.focus();
  await userEvent.keyboard('{ArrowDown}'.repeat(40));
  await expect
    .poll(() => document.querySelectorAll('[data-section="people"] [data-cell]:focus').length)
    .toBe(1);
  const focused = document
    .querySelector('[data-section="people"] [data-cell]:focus')
    ?.getAttribute('data-cell');
  expect(Number(focused)).toBeGreaterThanOrEqual(40 * 6);
  expect(list().scrollTop).toBeGreaterThan(0);
});

test('unicode search results replace the groups', async () => {
  const { screen } = await mountBoard();
  await userEvent.fill(screen.getByRole('searchbox').element(), 'fire');

  await expect.element(screen.getByRole('gridcell', { name: /fire/i }).first()).toBeVisible();
  expect(document.querySelector('[data-section="people"]')).toBeNull();
  expect(document.querySelector('[data-section="search"] [data-cell]')).not.toBeNull();
});

test('sticker rows keep every cell whole on one line', async () => {
  const { screen } = await mountBoard({ tab: 'sticker' });
  await expect.element(screen.getByRole('button', { name: ':alpha0:', exact: true })).toBeVisible();

  const rows = [...document.querySelectorAll('.grids ul')].map((list) =>
    [...list.querySelectorAll('button')].map((cell) => {
      const box = cell.getBoundingClientRect();
      return { top: box.top, bottom: box.bottom, left: box.left, right: box.right };
    })
  );
  expect(rows.length).toBeGreaterThan(1);
  for (const [index, cells] of rows.entries()) {
    expect(new Set(cells.map((cell) => cell.top)).size, `row ${String(index)}`).toBe(1);
    for (let column = 1; column < cells.length; column += 1) {
      expect(cells[column - 1]?.right, `row ${String(index)}`).toBeLessThanOrEqual(
        cells[column]?.left ?? 0
      );
    }
  }
  for (let index = 1; index < rows.length; index += 1) {
    const bottom = Math.max(...(rows[index - 1] ?? []).map((cell) => cell.bottom));
    const top = Math.min(...(rows[index] ?? []).map((cell) => cell.top));
    expect(bottom, `row ${String(index)}`).toBeLessThanOrEqual(top);
  }
});

test('the previewed shortcode is set in the interface font', async () => {
  const { screen } = await mountBoard({ tab: 'sticker' });
  const cell = screen.getByRole('button', { name: ':alpha0:', exact: true });
  await expect.element(cell).toBeVisible();
  cell.element().focus();

  await expect.poll(() => document.querySelector('.preview code')).not.toBeNull();
  const shortcode = document.querySelector('.preview code');
  const pack = document.querySelector('.preview-pack');
  if (!shortcode || !pack) throw new Error('the preview is not rendered');
  expect(getComputedStyle(shortcode).fontFamily).toBe(getComputedStyle(pack).fontFamily);
});

test('search shows matching emotes from different packs with the same shortcode', async () => {
  activePacks = ['one', 'two'].map((id) => ({
    id,
    origin: 'room',
    room_id: '!room:example.test',
    name: id,
    avatar_url: null,
    declared_name: null,
    declared_avatar_url: null,
    stable_event: false,
    legacy_event: false,
    attribution: null,
    usage: ['emoticon'],
    images: [
      {
        shortcode: 'duplicate',
        url: `mxc://example.test/${id}`,
        body: null,
        usage: ['emoticon'],
        info: null,
        source_pack: null,
      },
    ],
  }));
  const { screen } = await mountBoard();
  await userEvent.fill(screen.getByRole('searchbox').element(), 'duplicate');

  await expect
    .poll(() => screen.getByRole('button', { name: ':duplicate:' }).elements().length)
    .toBe(2);
});

test('a board opened while hidden still shows its emoji once visible', async () => {
  activePacks = [];
  const host = document.createElement('div');
  host.style.cssText = 'display: none; height: 600px; width: 400px';
  document.body.append(host);
  await render(EmoteBoard, {
    target: host,
    props: { roomId: '!room:example.test', unicode: true, onPick: vi.fn() },
  });
  await expect.poll(() => host.querySelector('.grids .unicode button')).not.toBeNull();

  host.style.display = 'flex';

  await expect
    .poll(
      () =>
        host.querySelector<HTMLElement>('.grids .unicode')?.closest<HTMLElement>('.virtual-row')
          ?.offsetHeight
    )
    .toBeGreaterThan(0);
  host.remove();
});

test('the phone sheet scrolls only the grid, not the sheet around it', async () => {
  await page.viewport(390, 750);
  document.documentElement.style.setProperty('--safe-area-inset-top', '59px');
  document.documentElement.style.setProperty('--safe-area-inset-bottom', '34px');
  Object.assign(core, { fetchMedia: vi.fn().mockResolvedValue(new Uint8Array()) });
  try {
    await render(SheetHarness);
    await expect.poll(() => document.querySelector('.grid-scroller')).not.toBeNull();
    const list = document.querySelector<HTMLElement>('.grid-scroller');
    if (!list) throw new Error('the board list is not rendered');
    expectScrollsInsideFrame(list);
  } finally {
    document.documentElement.style.removeProperty('--safe-area-inset-top');
    document.documentElement.style.removeProperty('--safe-area-inset-bottom');
  }
});

test('the phone sheet keeps its grid above the keyboard', async () => {
  await page.viewport(390, 844);
  document.documentElement.style.setProperty('--keyboard-height', '336px');
  Object.assign(core, { fetchMedia: vi.fn().mockResolvedValue(new Uint8Array()) });
  try {
    await render(SheetHarness);
    await expect.poll(() => document.querySelector('.board.sheet .grid-scroller')).not.toBeNull();
    const board = document.querySelector('.board.sheet');
    const grid = document.querySelector('.board.sheet .grid-scroller');
    if (!board || !grid) throw new Error('the board is not rendered');
    const visible = window.innerHeight - 336;

    expect(board.getBoundingClientRect().bottom).toBeLessThanOrEqual(visible + 1);
    expect(grid.getBoundingClientRect().top).toBeLessThan(visible - 48);
  } finally {
    document.documentElement.style.removeProperty('--keyboard-height');
  }
});
