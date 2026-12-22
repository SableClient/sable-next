import { isTauri } from '@tauri-apps/api/core';

import type { CoreClient } from './client.svelte.js';
import { isElectron } from '#lib/platform/electron.js';
import { wipeWebStorage } from '#lib/platform/session-storage.js';

export async function resetAppData(core: CoreClient): Promise<void> {
  const accountIds = core.accounts.map((account) => account.account_id);
  const failures: unknown[] = [];
  for (const accountId of accountIds) {
    await core.removeAccount(accountId).catch((error: unknown) => failures.push(error));
  }
  const storedInBrowser = !isTauri() && !isElectron() && !import.meta.env.VITE_SABLE_SERVER_URL;
  if (failures.length > 0 && !storedInBrowser) {
    throw new AggregateError(failures, 'Could not remove every account');
  }
  core.stop();
  await wipeWebStorage(accountIds);
}
