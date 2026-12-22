import { afterEach, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ electron: false, wipe: vi.fn(() => Promise.resolve()) }));
vi.mock('#lib/platform/electron.js', () => ({ isElectron: () => mocks.electron }));
vi.mock('#lib/platform/session-storage.js', () => ({ wipeWebStorage: mocks.wipe }));

import type { CoreClient } from './client.svelte.js';
import { resetAppData } from './reset-app-data.js';

function coreFailingFor(failing: string) {
  const removeAccount = vi.fn((id: string) =>
    id === failing ? Promise.reject(new Error('unavailable')) : Promise.resolve()
  );
  const core = {
    accounts: [{ account_id: 'a1' }, { account_id: 'a2' }],
    removeAccount,
    stop: vi.fn(),
  };
  return { core: core as unknown as CoreClient, removeAccount };
}

afterEach(() => {
  mocks.electron = false;
  mocks.wipe.mockClear();
});

test('a browser wipes its storage even when an account could not be removed', async () => {
  const { core, removeAccount } = coreFailingFor('a1');

  await resetAppData(core);

  expect(removeAccount).toHaveBeenCalledTimes(2);
  expect(mocks.wipe).toHaveBeenCalledWith(['a1', 'a2']);
});

test('an app that keeps accounts outside the web view reports one it could not remove', async () => {
  mocks.electron = true;
  const { core, removeAccount } = coreFailingFor('a1');

  await expect(resetAppData(core)).rejects.toThrow('Could not remove every account');

  expect(removeAccount).toHaveBeenCalledTimes(2);
  expect(mocks.wipe).not.toHaveBeenCalled();
});
