import { expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

import type { DeviceView, EncryptionStatusView } from '#src/generated/protocol';
import { setLanguage } from '#lib/i18n.js';

vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));
vi.mock('#lib/core/context.js', async () => {
  const mock = await import('#lib/core/__mocks__/context.js');
  return { useCoreClient: () => mock.core, provideCoreClient: vi.fn() };
});

import { core } from '#lib/core/__mocks__/context.js';
import DevicesSettings from './DevicesSettings.svelte';

const own: DeviceView = {
  device_id: 'OWN',
  display_name: 'Pixel 9 Pro',
  is_own: true,
  is_verified: false,
  has_keys: true,
  cross_signed: false,
  last_seen_ts: null,
  last_seen_ip: null,
};

const status: EncryptionStatusView = {
  verification: 'unverified',
  recovery: 'enabled',
  cross_signing_ready: true,
  backup_unlocked: false,
  signing_keys: { master: true, self_signing: true, user_signing: true },
  recovery_passphrase: false,
  account_data_key: false,
};

test('on a phone a long verify label moves under the device name instead of squeezing it', async () => {
  await setLanguage('ru');
  await page.viewport(360, 800);
  Object.assign(core.rpc.encryption, {
    status: vi.fn(() => Promise.resolve(status)),
    devices: vi.fn(() => Promise.resolve({ devices: [own] })),
    keyBackupStatus: vi.fn(() =>
      Promise.resolve({
        local_keys: 0,
        backed_up_keys: 0,
        cloud_keys: 0,
        can_restore: true,
        download: null,
      })
    ),
    dehydratedDevice: vi.fn(() => Promise.resolve('unsupported')),
  });

  try {
    await render(DevicesSettings);

    await expect
      .element(page.getByRole('button', { name: 'Подтвердить устройство' }))
      .toBeVisible();
    const name = document.querySelector('.status-item .device-name');
    if (!name) throw new Error('Expected the current device name');
    expect(name.getBoundingClientRect().width).toBeGreaterThan(80);
  } finally {
    await setLanguage('en');
  }
});
