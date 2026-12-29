import { onMount } from 'svelte';
import { goto } from '$app/navigation';
import { resolve } from '$app/paths';

import { runtimeConfig } from '#lib/config/runtime-config.js';
import type { CoreClient } from '#lib/core/client.svelte.js';
import { openSettings } from '#lib/features/settings/settings-navigation.js';
import { i18n } from '#lib/i18n.js';
import { setShellMenu, watchShellActions } from '#lib/platform/shell-actions.js';
import type { ShellAction, ShellMenuEntry } from '#lib/platform/shell-action-types.js';
import { redact } from '#lib/privacy/redact.js';
import type { AppLayout } from '#lib/ui/app-layout.svelte.js';
import { paletteState } from '#lib/ui/shortcuts/palette-state.svelte.js';
import { toasts } from '#lib/ui/toasts.svelte.js';

export function trackShellMenu(core: CoreClient, appLayout: AppLayout): void {
  let accountSwitching = $state(false);
  onMount(() => {
    void runtimeConfig().then((config) => {
      accountSwitching = !config.disableAccountSwitcher;
    });
  });

  function runShellAction(action: ShellAction): void {
    if (action.kind === 'search') {
      paletteState.open = true;
    } else if (action.kind === 'settings') {
      openSettings(appLayout.current);
    } else if (accountSwitching && action.accountId !== core.session?.account_id) {
      core
        .switchAccount(action.accountId)
        .then(() => goto(resolve('/(app)/rooms')))
        .catch((cause: unknown) => {
          console.warn('[sable nav] switching account failed', cause);
          toasts.error(i18n.t('nav.switchAccountFailed'));
        });
    }
  }
  onMount(() => watchShellActions(runShellAction));
  $effect(() => {
    const entries: ShellMenuEntry[] = [
      { kind: 'settings', label: i18n.t('shortcuts.openSettings') },
      { kind: 'search', label: i18n.t('shortcuts.paletteTitle') },
    ];
    if (accountSwitching) {
      for (const account of core.accounts) {
        if (account.account_id === core.session?.account_id || entries.length >= 8) continue;
        entries.push({
          kind: 'account',
          accountId: account.account_id,
          label: i18n.t('nav.switchToAccount', { account: redact(account.user_id) }),
        });
      }
    }
    setShellMenu(entries);
  });
}
