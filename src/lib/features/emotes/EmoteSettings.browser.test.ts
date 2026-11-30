import { expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

import { setLanguage } from '#lib/i18n.js';

vi.mock('#lib/core/context.js', async () => {
  const mock = await import('#lib/core/__mocks__/context.js');
  return { useCoreClient: () => mock.core, provideCoreClient: vi.fn() };
});
vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));
vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('#lib/rooms/room-list.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#lib/rooms/room-list.svelte.js')>()),
  useRoomList: () => ({ labelFor: () => 'Emoji room' }),
}));

import { core } from '#lib/core/__mocks__/context.js';
import EmoteSettings from './EmoteSettings.svelte';

test('the page does not scroll by itself inside settings, so the pack save bar can stick', async () => {
  const scroll = document.createElement('div');
  scroll.className = 'settings-scroll';
  document.body.append(scroll);
  await render(EmoteSettings, { target: scroll });

  await expect.poll(() => scroll.querySelector('.app-page-shell')).not.toBeNull();
  const shell = scroll.querySelector<HTMLElement>('.app-page-shell');
  if (!shell) throw new Error('Missing page shell');
  expect(getComputedStyle(shell).overflowY).toBe('visible');
});

test('on a phone the room pack buttons move under the room name instead of overflowing', async () => {
  await setLanguage('hu');
  await page.viewport(360, 800);
  Object.assign(core.rpc.packs, {
    listAll: vi.fn(() =>
      Promise.resolve([
        {
          id: 'animals',
          origin: 'room',
          room_id: '!emoji:example.org',
          name: 'Animals',
          declared_name: 'Animals',
          declared_avatar_url: null,
          usage: ['emoticon'],
          images: [],
        },
      ])
    ),
    subscriptions: vi.fn(() => Promise.resolve([])),
  });

  try {
    await render(EmoteSettings);

    await expect.poll(() => document.querySelector('.room-heading')).not.toBeNull();
    const heading = document.querySelector('.room-heading');
    const name = heading?.querySelector('span');
    if (!heading || !name) throw new Error('Expected a room heading');
    expect(heading.scrollWidth).toBeLessThanOrEqual(heading.clientWidth);
    expect(name.getBoundingClientRect().width).toBeGreaterThan(60);
  } finally {
    await setLanguage('en');
  }
});
