import { expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';

import RoomIcon from './RoomIcon.svelte';

test.each([
  ['globe', 'public'],
  ['lock', 'invite'],
] as const)('the %s badge glyph fills its disc', async (overlay, joinRule) => {
  const screen = await render(RoomIcon, { roomKind: 'text', hasParent: false, joinRule });
  screen.container.style.fontSize = '32px';

  const badge = screen.container.querySelector<HTMLElement>(`.room-icon-badge.${overlay}`);
  if (!badge) throw new Error('the badge is not rendered');
  const glyph = badge.querySelector('svg');
  if (!glyph) throw new Error('the badge glyph is not rendered');
  await expect.poll(() => badge.getBoundingClientRect().width).toBeGreaterThan(0);
  expect(glyph.getBoundingClientRect().toJSON()).toEqual(badge.getBoundingClientRect().toJSON());
});
