import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));
vi.mock('#lib/core/context.js', () => import('#lib/core/__mocks__/context.js'));
vi.mock('#lib/features/call/call-session.svelte.js', () => ({
  useCallSession: () => ({ active: false, roomId: null }),
}));
vi.mock('#lib/spaces/sidebar-layout.svelte.js', () => ({
  useSpaceSidebar: () => ({ items: [], openFolders: new Set() }),
}));
vi.mock('#lib/rooms/presence.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#lib/rooms/presence.svelte.js')>()),
  usePresenceStore: () => ({ get: () => null, peek: () => null }),
}));

import type { CoreClient } from '#lib/core/client.svelte.js';
import { core } from '#lib/core/__mocks__/context.js';
import { visit } from '#lib/test-support/app-state.js';
import Harness from './AppShellHarness.test.svelte';

const shellCore = core as unknown as CoreClient;

beforeEach(() => {
  Object.assign(core, {
    accounts: [],
    crashed: null,
    deviceList: [],
    localNetworkBlocked: null,
    localNetworkOffer: null,
    verification: null,
  });
  visit('/inbox');
});

afterEach(async () => {
  document.documentElement.style.removeProperty('--safe-area-inset-left');
  document.documentElement.style.removeProperty('--safe-area-inset-right');
  document.documentElement.style.removeProperty('--safe-area-inset-bottom');
  localStorage.removeItem('sable-room-navigation-width');
  await page.viewport(414, 800);
});

test('the room navigation width set from the keyboard is restored on the next load', async () => {
  await page.viewport(1280, 900);
  const first = await render(Harness, { core: shellCore });
  const handle = first.getByRole('slider', { name: 'Resize rooms' });
  await expect.element(handle).toHaveAttribute('aria-valuenow', '288');

  (handle.element() as HTMLElement).focus();
  await userEvent.keyboard('{ArrowRight}');
  await expect.element(handle).toHaveAttribute('aria-valuenow', '368');
  await first.unmount();

  const second = await render(Harness, { core: shellCore });
  await expect
    .element(second.getByRole('slider', { name: 'Resize rooms' }))
    .toHaveAttribute('aria-valuenow', '368');
});
