<script lang="ts">
  import ArrowClockwiseIcon from 'phosphor-svelte/lib/ArrowClockwiseIcon';

  import type { KeyBackupDownloadView } from '#src/generated/protocol';
  import { useCoreClient } from '#lib/core/context.js';
  import { i18n, t } from '#lib/i18n.js';
  import Alert from '#lib/ui/primitives/Alert.svelte';
  import Button from '#lib/ui/primitives/Button.svelte';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';
  import { Loader } from '#lib/ui/loader.svelte.js';
  import Progress from '#lib/ui/primitives/Progress.svelte';
  import SettingsSection from '#lib/ui/primitives/SettingsSection.svelte';

  let { onUnlock }: { onUnlock: () => void } = $props();
  const core = useCoreClient();
  let download = $state<KeyBackupDownloadView | null>(null);
  let downloadFailed = $state(false);
  let requesting = $state(false);
  let downloadUpdates = 0;

  $effect(() => {
    const accountId = core.session?.account_id;
    void core.encryption?.backup_unlocked;
    downloadUpdates = 0;
    download = null;
    downloadFailed = false;
    requesting = false;
    const unsubscribe = core.subscribeEvents((event) => {
      if (event.type !== 'key_backup_download' || event.download.account_id !== accountId) return;
      downloadUpdates += 1;
      download = event.download;
      if (download.state === 'failed') downloadFailed = true;
      if (download.state === 'complete' || download.state === 'failed') void refresh();
    });
    const timer = setInterval(() => void refresh(), 15_000);
    return () => {
      clearInterval(timer);
      unsubscribe();
    };
  });

  const backup = new Loader(
    async () => {
      const updates = downloadUpdates;
      return { view: await core.rpc.encryption.keyBackupStatus(), updates };
    },
    {
      resetOn: () => `${core.session?.account_id}/${core.encryption?.backup_unlocked}`,
      onLoad: ({ view, updates }) => {
        if (updates === downloadUpdates && !requesting) download = view.download;
        if (download?.state !== 'failed') downloadFailed = false;
      },
    }
  );
  let status = $derived(backup.data?.view ?? null);
  let loading = $derived(backup.loading);
  let error = $derived(
    downloadFailed
      ? t('settings.keyBackupDownloadFailed')
      : backup.failed
        ? t('settings.keyBackupStatusFailed')
        : null
  );

  async function refresh(): Promise<void> {
    await backup.load();
  }

  let busy = $derived(
    requesting || download?.state === 'downloading' || download?.state === 'importing'
  );
  let progressLabel = $derived(
    download?.state === 'downloading'
      ? i18n.t('settings.keyBackupDownloading')
      : i18n.t('settings.keyBackupProgress', {
          processed: download?.processed ?? 0,
          count: download?.total ?? 0,
          total: download?.total ?? 0,
        })
  );

  async function restore(): Promise<void> {
    if (busy || !status?.can_restore) return;
    const accountId = core.session?.account_id;
    const requestId = crypto.randomUUID();
    requesting = true;
    downloadFailed = false;
    download = {
      account_id: accountId ?? '',
      request_id: requestId,
      state: 'downloading',
      total: null,
      processed: 0,
      imported: 0,
      failed: 0,
    };
    try {
      const result = await core.rpc.encryption.downloadKeyBackup({ request_id: requestId });
      if (core.session?.account_id !== accountId) return;
      download = result;
      await refresh();
    } catch {
      if (core.session?.account_id !== accountId) return;
      if (download?.request_id === requestId) download = { ...download, state: 'failed' };
      downloadFailed = true;
    } finally {
      if (core.session?.account_id === accountId) requesting = false;
    }
  }
</script>

<SettingsSection headingId="key-backup-heading" title={i18n.t('settings.keyBackupTitle')}>
  {#snippet titleActions()}
    <IconButton
      variant="subtle"
      size="small"
      label={i18n.t('common.refresh')}
      disabled={loading || busy}
      onclick={() => void refresh()}
    >
      <ArrowClockwiseIcon />
    </IconButton>
  {/snippet}
  <div class="backup-settings">
    {#if error}<Alert variant="critical" role="alert">{error}</Alert>{/if}
    {#if status}
      <div class="backup-counts">
        <p>
          {status.cloud_keys === null
            ? i18n.t('settings.keyBackupDisabled')
            : i18n.t('settings.keyBackupCloudCount', { count: status.cloud_keys })}
        </p>
        <p class="secondary">
          {i18n.t('settings.keyBackupLocalCount', { count: status.local_keys })}
        </p>
        {#if status.cloud_keys !== null}
          <p class="secondary">
            {i18n.t('settings.keyBackupUploadCount', {
              backedUp: status.backed_up_keys,
              count: status.local_keys,
              total: status.local_keys,
            })}
          </p>
          {#if !status.can_restore}
            <p class="secondary">
              {i18n.t('settings.keyBackupLocked')}
            </p>
          {/if}
        {/if}
      </div>
    {:else if loading}
      <p role="status">{i18n.t('settings.keyBackupLoading')}</p>
    {/if}
    {#if download}
      <div class="download-status">
        {#if busy}
          <p role="status">{progressLabel}</p>
          <Progress
            value={
              download.total === null
                ? null
                : download.total === 0
                  ? 100
                  : Math.min(100, (download.processed / download.total) * 100)
            }
            label={progressLabel}
          />
        {:else if download.state === 'complete'}
          <p role="status">
            {i18n.t('settings.keyBackupRestored', {
              downloaded: download.processed - download.failed,
              count: download.total,
              total: download.total,
            })}
          </p>
          <p class="secondary">
            {i18n.t('settings.keyBackupImported', { count: download.imported })}
          </p>
        {/if}
        {#if download.failed > 0}
          <Alert variant="warning">
            {i18n.t('settings.keyBackupInvalidKeys', { count: download.failed })}
          </Alert>
        {/if}
      </div>
    {/if}
    {#if status && status.cloud_keys !== null}
      <div class="backup-actions">
        {#if status.can_restore}
          <Button variant="secondary" size="small" loading={busy} onclick={() => void restore()}>
            {i18n.t('settings.keyBackupDownload')}
          </Button>
        {:else}
          <Button variant="secondary" size="small" onclick={onUnlock}>
            {i18n.t('settings.recoveryIncompleteAction')}
          </Button>
        {/if}
      </div>
    {/if}
  </div>
</SettingsSection>

<style>
  .backup-settings {
    display: grid;
    gap: var(--space-300);
    padding: var(--space-400);
  }

  .backup-counts,
  .download-status {
    display: grid;
    gap: var(--space-100);
  }

  p {
    font-variant-numeric: tabular-nums;
    margin: 0;
    overflow-wrap: anywhere;
  }

  .secondary {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
  }

  .backup-actions {
    display: flex;
  }
</style>
