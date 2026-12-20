import { expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

import { setLanguage } from '#lib/i18n.js';

import { buildHierarchySections } from './space-hierarchy';
import { sectionProps, space } from './lobby-section-fixtures';
import SpaceLobbySection from './SpaceLobbySection.svelte';

test('a long subspace name truncates instead of widening the lobby', async () => {
  await page.viewport(390, 800);
  const name = 'some subspace with a really long name that does not fit on a phone';
  const [section] = buildHierarchySections(
    [
      space('!root:example.org', 'public', ['!sub:example.org']),
      space('!sub:example.org', 'public', [], name),
    ],
    '!root:example.org',
    { joined: [], keepEmpty: ['!sub:example.org'] }
  );

  await render(SpaceLobbySection, sectionProps(section, []));

  expect(document.documentElement.scrollWidth).toBe(390);
});

test('a long room name and topic stay within a narrow lobby', async () => {
  await page.viewport(320, 800);
  const child = {
    ...space('!room:example.org', 'public', [], 'A very long room name '.repeat(8)),
    is_space: false,
    topic: 'A very long room topic '.repeat(8),
  };
  const [section] = buildHierarchySections(
    [space('!root:example.org', 'public', [child.room_id]), child],
    '!root:example.org',
    { joined: [] }
  );

  await render(SpaceLobbySection, sectionProps(section, []));

  const room = document.querySelector('.room');
  const text = room?.querySelector('.room-text');
  if (!room || !text) throw new Error('Expected a room row');
  expect(room.scrollWidth).toBeLessThanOrEqual(room.clientWidth);
  expect(text.scrollWidth).toBeLessThanOrEqual(text.clientWidth);
});

test('a long join label moves under the room name instead of squeezing it', async () => {
  await setLanguage('ru');
  await page.viewport(360, 800);
  const child = {
    ...space('!room:example.org', 'public', [], 'Russian Fedora'),
    is_space: false,
  };
  const [section] = buildHierarchySections(
    [space('!root:example.org', 'public', [child.room_id]), child],
    '!root:example.org',
    { joined: [] }
  );

  try {
    await render(SpaceLobbySection, sectionProps(section, []));

    const name = document.querySelector('.room .room-name');
    const text = document.querySelector('.room .room-text');
    const actions = document.querySelector('.room .room-actions');
    if (!name || !text || !actions) throw new Error('Expected a room row');
    expect(name.getBoundingClientRect().height).toBeLessThan(40);
    expect(actions.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      text.getBoundingClientRect().bottom
    );
  } finally {
    await setLanguage('en');
  }
});

test('a long subspace join label moves under the subspace name instead of squeezing it', async () => {
  await setLanguage('uk');
  await page.viewport(360, 800);
  const [section] = buildHierarchySections(
    [
      space('!root:example.org', 'public', ['!sub:example.org']),
      space('!sub:example.org', 'knock', [], 'Linux gaming'),
    ],
    '!root:example.org',
    { joined: [], keepEmpty: ['!sub:example.org'] }
  );

  try {
    await render(SpaceLobbySection, sectionProps(section, []));

    const header = document.querySelector('.section-header');
    const name = document.querySelector('.section-header .section-name');
    if (!header || !name) throw new Error('Expected a subspace header');
    expect(header.querySelector('.section-join')).not.toBeNull();
    expect(header.scrollWidth).toBeLessThanOrEqual(header.clientWidth);
    expect(name.getBoundingClientRect().width).toBeGreaterThan(80);
  } finally {
    await setLanguage('en');
  }
});

test('an ask to join button stays on the room row on a phone', async () => {
  await page.viewport(360, 800);
  const child = { ...space('!room:example.org', 'knock', [], 'LibreWolf Build'), is_space: false };
  const [section] = buildHierarchySections(
    [space('!root:example.org', 'public', [child.room_id]), child],
    '!root:example.org',
    { joined: [] }
  );

  await render(SpaceLobbySection, sectionProps(section, []));

  const text = document.querySelector('.room .room-text');
  const actions = document.querySelector('.room .room-actions');
  if (!text || !actions) throw new Error('Expected a room row');
  expect(actions.getBoundingClientRect().top).toBeLessThan(text.getBoundingClientRect().bottom);
});
