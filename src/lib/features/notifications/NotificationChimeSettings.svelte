<script lang="ts">
  import { i18n } from '#lib/i18n.js';
  import { nativeFilePicker } from '#lib/platform/native-file-picker.js';
  import { NOTIFICATION_CHIMES, type NotificationChime } from '#lib/settings/definitions.js';
  import { preferences, setPreference } from '#lib/settings/preferences.svelte.js';
  import Button from '#lib/ui/primitives/Button.svelte';
  import Select from '#lib/ui/primitives/Select.svelte';
  import SettingsRow from '#lib/ui/primitives/SettingsRow.svelte';
  import { toasts } from '#lib/ui/toasts.svelte.js';
  import '#lib/ui/primitives/file-button.css';
  import '#lib/ui/primitives/settings-row.css';

  import {
    CUSTOM_CHIME_MAX_BYTES,
    CUSTOM_CHIME_MAX_SECONDS,
    CustomChimeError,
    readCustomChime,
  } from './custom-chime';
  import { deleteCustomChime, loadCustomChime, saveCustomChime } from './custom-chime-store';
  import { forgetCustomChime, playSound } from './sound';

  let hasCustom = $state(false);
  let busy = $state(false);

  void loadCustomChime().then(
    (bytes) => {
      hasCustom = bytes !== undefined;
    },
    (error: unknown) => {
      console.warn('[sable notification sound] custom sound unreadable', error);
    }
  );

  const items = $derived(
    NOTIFICATION_CHIMES.filter((chime) => chime !== 'custom' || hasCustom).map((chime) => ({
      value: chime,
      label: i18n.t(`settings.notificationChimes.${chime}`),
    }))
  );

  async function upload(file: File): Promise<void> {
    busy = true;
    try {
      await saveCustomChime(await readCustomChime(file));
      forgetCustomChime();
      hasCustom = true;
      setPreference('notificationChime', 'custom');
      preview();
    } catch (error) {
      if (error instanceof CustomChimeError) {
        toasts.error(
          i18n.t(`settings.notificationChimeErrors.${error.problem}`, {
            size: CUSTOM_CHIME_MAX_BYTES / 1_000_000,
            seconds: CUSTOM_CHIME_MAX_SECONDS,
          })
        );
      } else {
        console.warn('[sable notification sound] custom sound upload failed', error);
        toasts.error(i18n.t('errors.actionFailed'));
      }
    } finally {
      busy = false;
    }
  }

  async function remove(): Promise<void> {
    busy = true;
    try {
      await deleteCustomChime();
      forgetCustomChime();
      hasCustom = false;
      if (preferences.notificationChime === 'custom') setPreference('notificationChime', 'default');
    } catch (error) {
      console.warn('[sable notification sound] custom sound removal failed', error);
      toasts.error(i18n.t('errors.actionFailed'));
    } finally {
      busy = false;
    }
  }

  function preview(): void {
    playSound('notification').catch((error: unknown) => {
      console.warn('[sable notification sound] preview failed', error);
    });
  }
</script>

<ul class="settings-rows">
  <SettingsRow
    id="notification-chime"
    title={i18n.t('settings.notificationChime')}
    description={i18n.t('settings.notificationChimeHint')}
    key="notificationChime"
  >
    <Select
      {items}
      value={preferences.notificationChime}
      aria-label={i18n.t('settings.notificationChime')}
      onValueChange={(value) => {
        setPreference('notificationChime', value as NotificationChime);
        preview();
      }}
    />
  </SettingsRow>
  <SettingsRow
    id="notification-chime-file"
    title={i18n.t('settings.notificationChimeFile')}
    description={i18n.t('settings.notificationChimeFileHint', {
      size: CUSTOM_CHIME_MAX_BYTES / 1_000_000,
      seconds: CUSTOM_CHIME_MAX_SECONDS,
    })}
  >
    <div class="actions">
      {#if hasCustom}
        <Button variant="ghost" size="small" disabled={busy} onclick={() => void remove()}>
          {i18n.t('settings.notificationChimeRemove')}
        </Button>
      {/if}
      <label class="file-button btn btn-secondary btn-small">
        <input
          {@attach nativeFilePicker}
          type="file"
          accept="audio/*"
          disabled={busy}
          onchange={(event: Event & { currentTarget: HTMLInputElement }) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) void upload(file);
          }}
        />
        {i18n.t(
          hasCustom ? 'settings.notificationChimeReplace' : 'settings.notificationChimeUpload'
        )}
      </label>
    </div>
  </SettingsRow>
</ul>

<style>
  .actions {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-200);
    justify-content: flex-end;
  }
</style>
