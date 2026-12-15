<script lang="ts">
  import { useCoreClient } from '#lib/core/context.js';
  import { i18n, t } from '#lib/i18n.js';
  import Alert from '#lib/ui/primitives/Alert.svelte';
  import SettingsRow from '#lib/ui/primitives/SettingsRow.svelte';
  import Switch from '#lib/ui/primitives/Switch.svelte';
  import { Loader } from '#lib/ui/loader.svelte.js';
  import '#lib/ui/primitives/settings-row.css';
  import RecoveryKeyUnlock from './RecoveryKeyUnlock.svelte';

  const core = useCoreClient();
  const loader = new Loader(() => core.rpc.encryption.dehydratedDevice(), {
    resetOn: () => `${core.session?.account_id}/${core.encryption?.recovery}`,
  });
  let status = $derived(loader.data);
  let saving = $state(false);
  let failed = $state(false);
  let error = $derived(failed || loader.failed ? t('settings.dehydratedDeviceFailed') : null);

  function refresh(): void {
    failed = false;
    void loader.load();
  }

  async function setEnabled(enabled: boolean): Promise<void> {
    saving = true;
    failed = false;
    try {
      loader.set(await core.rpc.encryption.setDehydratedDevice({ enabled }));
    } catch {
      failed = true;
    } finally {
      saving = false;
    }
  }
</script>

{#if status && status !== 'unsupported'}
  <ul class="settings">
    <SettingsRow
      id="dehydrated-device"
      title={i18n.t('settings.dehydratedDevice')}
      description={i18n.t(
        status === 'needs_recovery_key'
          ? 'settings.dehydratedDeviceNeedsRecoveryKey'
          : 'settings.dehydratedDeviceHint'
      )}
      control="dehydrated-device-switch"
    >
      <Switch
        id="dehydrated-device-switch"
        label={i18n.t('settings.dehydratedDevice')}
        checked={status !== 'disabled'}
        disabled={saving}
        onCheckedChange={(checked) => void setEnabled(checked)}
      />
    </SettingsRow>
  </ul>
  {#if status === 'needs_recovery_key'}
    <RecoveryKeyUnlock id="dehydrated-device-key" onUnlocked={refresh} />
  {/if}
{/if}
{#if error}<Alert variant="critical" role="alert">{error}</Alert>{/if}

<style>
  .settings {
    list-style: none;
    margin: 0;
    padding: 0;
  }
</style>
