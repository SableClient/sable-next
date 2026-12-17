<script lang="ts">
  import { onMount } from 'svelte';
  import { redact } from '#lib/privacy/redact.js';

  import type { RegisteredPusherView } from '#src/generated/protocol';
  import { useCoreClient } from '#lib/core/context.js';
  import { i18n } from '#lib/i18n.js';
  import Alert from '#lib/ui/primitives/Alert.svelte';
  import SettingsAnchorLink from '#lib/ui/primitives/SettingsAnchorLink.svelte';
  import SettingsRow from '#lib/ui/primitives/SettingsRow.svelte';
  import Switch from '#lib/ui/primitives/Switch.svelte';
  import '#lib/ui/primitives/settings-row.css';

  const EMAIL_APP_ID = 'm.email';
  const core = useCoreClient();

  let addresses = $state.raw<string[] | null>(null);
  let pushers = $state.raw<RegisteredPusherView[]>([]);
  let busy = $state(false);
  let failure = $state<'load' | 'change' | null>(null);
  let alive = true;

  async function reload(): Promise<void> {
    const [contacts, registered] = await Promise.all([
      core.rpc.account.contacts(),
      core.rpc.push.webPushers(),
    ]);
    if (!alive) return;
    addresses = contacts;
    pushers = registered;
  }

  onMount(() => {
    reload().catch((error: unknown) => {
      console.warn('[sable notifications] loading email notifications failed', error);
      if (alive) failure = 'load';
    });
    return () => {
      alive = false;
    };
  });

  function enabled(address: string): boolean {
    return pushers.some((pusher) => pusher.app_id === EMAIL_APP_ID && pusher.pushkey === address);
  }

  async function toggle(address: string, on: boolean): Promise<void> {
    busy = true;
    failure = null;
    try {
      if (on) await core.rpc.push.setEmailPusher({ address });
      else await core.rpc.push.removePusher({ pushkey: address, app_id: EMAIL_APP_ID });
      await reload();
    } catch (error) {
      console.warn('[sable notifications] changing email notifications failed', error);
      if (alive) failure = 'change';
    } finally {
      if (alive) busy = false;
    }
  }
</script>

<section class="settings-form" aria-labelledby="email-notifications">
  <div class="settings-heading-row">
    <h3 id="email-notifications" data-settings-outline>
      {i18n.t('settings.emailNotifications')}
    </h3>
    <SettingsAnchorLink anchor="email-notifications" />
  </div>
  <p class="hint settings-description">
    {addresses?.length === 0
      ? i18n.t('settings.emailNotificationsNoAddress')
      : i18n.t('settings.emailNotificationsHint')}
  </p>

  {#if failure}
    <Alert variant="warning" role="status">
      <p>
        {failure === 'load'
          ? i18n.t('settings.emailNotificationsLoadFailed')
          : i18n.t('settings.emailNotificationsFailed')}
      </p>
    </Alert>
  {/if}

  {#if addresses && addresses.length > 0}
    <ul class="settings-rows">
      {#each addresses as address, index (address)}
        <SettingsRow
          id={`email-notifications-${String(index)}`}
          title={redact(address)}
          control={`email-notifications-${String(index)}-switch`}
        >
          <Switch
            id={`email-notifications-${String(index)}-switch`}
            checked={enabled(address)}
            disabled={busy}
            label={i18n.t('settings.emailNotificationsFor', { address })}
            onCheckedChange={(on) => void toggle(address, on)}
          />
        </SettingsRow>
      {/each}
    </ul>
  {/if}
</section>
