<script lang="ts">
  import { redact } from '#lib/privacy/redact.js';

  import { useCoreClient } from '#lib/core/context.js';
  import { i18n } from '#lib/i18n.js';
  import { Loader } from '#lib/ui/loader.svelte.js';
  import Alert from '#lib/ui/primitives/Alert.svelte';
  import SettingsAnchorLink from '#lib/ui/primitives/SettingsAnchorLink.svelte';
  import SettingsRow from '#lib/ui/primitives/SettingsRow.svelte';
  import Switch from '#lib/ui/primitives/Switch.svelte';
  import '#lib/ui/primitives/settings-row.css';

  const EMAIL_APP_ID = 'm.email';
  const core = useCoreClient();

  const loader = new Loader(
    () => Promise.all([core.rpc.account.contacts(), core.rpc.push.webPushers()]),
    {
      onError: (error) =>
        console.warn('[sable notifications] loading email notifications failed', error),
    }
  );
  let addresses = $derived(loader.data?.[0] ?? null);
  let pushers = $derived(loader.data?.[1] ?? []);
  let busy = $state(false);
  let changeFailed = $state(false);

  function enabled(address: string): boolean {
    return pushers.some((pusher) => pusher.app_id === EMAIL_APP_ID && pusher.pushkey === address);
  }

  async function toggle(address: string, on: boolean): Promise<void> {
    busy = true;
    changeFailed = false;
    try {
      if (on) await core.rpc.push.setEmailPusher({ address });
      else await core.rpc.push.removePusher({ pushkey: address, app_id: EMAIL_APP_ID });
      if (!(await loader.load())) changeFailed = true;
    } catch (error) {
      console.warn('[sable notifications] changing email notifications failed', error);
      changeFailed = true;
    } finally {
      busy = false;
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

  {#if changeFailed || loader.failed}
    <Alert variant="warning" role="status">
      <p>
        {changeFailed
          ? i18n.t('settings.emailNotificationsFailed')
          : i18n.t('settings.emailNotificationsLoadFailed')}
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
