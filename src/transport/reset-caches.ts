import * as Sentry from '@sentry/sveltekit';

import { resetWebStorage } from '#lib/platform/session-storage.js';

export async function resetCachesWith(
  resetCore: () => Promise<unknown>,
  accountIds: readonly string[]
): Promise<void> {
  try {
    await resetCore();
    await resetWebStorage(accountIds);
  } catch (error) {
    Sentry.captureException(error, { tags: { source: 'cache-reset' } });
    console.error('[sable transport] the local caches were not fully cleared', error);
  }
}
