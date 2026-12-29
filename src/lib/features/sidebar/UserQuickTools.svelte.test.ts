// @vitest-environment happy-dom

import { fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));

import { visit } from '#lib/test-support/app-state.js';
import { resetNavigation } from '#lib/test-support/app-navigation.js';
vi.mock('#lib/i18n.js', () => import('#lib/test-support/i18n.js'));
vi.mock('#lib/rooms/room-list.svelte.js', () => ({
  useRoomList: () => ({ rooms: [], notificationMode: () => 'all_messages' }),
}));
vi.mock('#lib/core/context.js');
vi.mock('#lib/rooms/presence.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  usePresenceStore: () => ({ get: () => null, peek: () => null }),
}));

import { preferences } from '#lib/settings/preferences.svelte.js';
import { paletteState } from '#lib/ui/shortcuts/palette-state.svelte.js';
import TooltipProvider from '#lib/ui/primitives/TooltipProvider.svelte';
import UserQuickToolsHarness from './UserQuickToolsHarness.test.svelte';
import type { PriorityProvider } from './alerts';

beforeEach(() => {
  visit('/rooms');
});

afterEach(() => {
  paletteState.open = false;
  preferences.showHome = false;
  resetNavigation();
});

function setup(
  props: { mobile?: boolean; compact?: boolean; alertProviders?: PriorityProvider[] } = {
    mobile: true,
  }
): void {
  render(UserQuickToolsHarness, props, { wrapper: TooltipProvider });
}

test('the mobile bar links navigation and inbox as pages, not overlays', async () => {
  setup();

  const navigate = screen.getByRole('link', { name: 'shortcuts.paletteTitle' });
  expect(navigate).toHaveAttribute('href', '/navigate');
  await fireEvent.click(navigate);
  expect(paletteState.open).toBe(false);

  const inbox = screen.getByRole('link', { name: 'nav.inbox' });
  expect(inbox).toHaveAttribute('href', '/inbox');
  expect(await fireEvent.click(inbox)).toBe(true);
});

test.each(['/rooms', '/direct', '/space/!alpha:example.test'])(
  'the mobile messages tab stays current on the %s room list',
  (path) => {
    visit(path);
    setup();

    expect(screen.getByRole('link', { name: 'nav.messages' })).toHaveAttribute(
      'aria-current',
      'page'
    );
  }
);
