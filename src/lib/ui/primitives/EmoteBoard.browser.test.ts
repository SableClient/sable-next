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

import EmoteBoard from './EmoteBoard.svelte';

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
