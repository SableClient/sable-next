import { expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

import { setLanguage } from '#lib/i18n.js';

vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('#lib/core/context.js', async () => {
  const mock = await import('#lib/core/__mocks__/context.js');
  return { useCoreClient: () => mock.core, provideCoreClient: vi.fn() };
});
vi.mock('#lib/rooms/room-list.svelte.js', async (importActual) => ({
  ...(await importActual<typeof import('#lib/rooms/room-list.svelte.js')>()),
  useRoomList: () => ({ rooms: [] }),
}));

import { core } from '#lib/core/__mocks__/context.js';
import UserSecurityDialog from './UserSecurityDialog.svelte';

test('on a phone a device keeps a readable name next to its badge and block button', async () => {
  await setLanguage('bg');
  await page.viewport(360, 800);
  Object.assign(core.rpc.encryption, {
    userSecurity: vi.fn(() =>
      Promise.resolve({
        verification: 'unverified' as const,
        verification_violation: false,
        devices: [
          {
            device_id: 'ABCDEFGHIJ',
            display_name: 'Alice phone',
            verified: false,
            cross_signed: false,
            blocked: false,
          },
        ],
      })
    ),
  });

  try {
    await render(UserSecurityDialog, {
      open: true,
      userId: '@alice:example.org',
      displayName: 'Alice',
      onOpenChange: () => {},
    });

    await expect.element(page.getByText('ABCDEFGHIJ')).toBeVisible();
    const name = document.querySelector('.security-device-name');
    if (!name) throw new Error('Expected a device name');
    expect(name.getBoundingClientRect().width).toBeGreaterThan(80);
  } finally {
    await setLanguage('en');
  }
});
