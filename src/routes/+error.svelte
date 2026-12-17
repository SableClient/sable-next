<script lang="ts">
  import PageTitle from '#lib/ui/primitives/PageTitle.svelte';
  import { copyText } from '#lib/platform/clipboard.js';
  import * as Sentry from '@sentry/sveltekit';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { reportTarget } from '#lib/deployment/links.js';
  import { reportProblem } from '#lib/features/feedback/report-problem.svelte.js';
  import { i18n } from '#lib/i18n.js';
  import { useCoreClient } from '#lib/core/context.js';
  import { deleteAccountWebStorage } from '#lib/platform/session-storage.js';
  import { electronBridge } from '#lib/platform/electron.js';
  import Button from '#lib/ui/primitives/Button.svelte';
  import ConfirmDialog from '#lib/ui/primitives/ConfirmDialog.svelte';
  import TextArea from '#lib/ui/primitives/TextArea.svelte';

  let details = $state('');
  let detailsSent = $state(false);
  let copied = $state(false);
  let confirmingReset = $state(false);
  let recovering = $state(false);
  let recoveryFailed = $state(false);

  function coreClient() {
    try {
      return useCoreClient();
    } catch {
      return undefined;
    }
  }

  const core = coreClient();

  let crash = $derived(page.error?.stack !== undefined || page.error?.eventId !== undefined);
  let eventId = $derived(page.error?.eventId);

  function reloadApp(): void {
    void goto(resolve('/(app)/rooms'));
  }

  async function copyError(): Promise<void> {
    const error = page.error;
    if (!error) return;
    const stack = error.stack ?? '';
    const text = stack.includes(error.message) ? stack : [error.message, stack].join('\n\n');
    try {
      await copyText(text.trim());
      copied = true;
    } catch (failure) {
      console.debug('[sable] clipboard unavailable', failure);
    }
  }

  async function recover(action: () => Promise<void>): Promise<void> {
    recovering = true;
    recoveryFailed = false;
    try {
      await action();
      window.location.reload();
    } catch (failure) {
      console.warn('[sable] recovery from the error page failed', failure);
      recovering = false;
      recoveryFailed = true;
      confirmingReset = false;
    }
  }

  async function clearCache(): Promise<void> {
    if (!core) return;
    await core.resetCaches();
    await electronBridge()?.clearWebCaches();
  }

  async function resetAppData(): Promise<void> {
    if (!core) return;
    for (const { account_id } of core.accounts) {
      await core.removeAccount(account_id).catch(() => deleteAccountWebStorage(account_id));
    }
  }

  async function reportCrash(): Promise<void> {
    const error = page.error;
    if (!error) return;
    await reportProblem(
      [details.trim(), '```', error.stack ?? error.message, '```'].filter(Boolean).join('\n')
    );
  }

  function sendDetails(): void {
    if (eventId === undefined || details.trim() === '') return;
    Sentry.captureFeedback({
      message: details.trim(),
      name: 'Crash report follow-up',
      associatedEventId: eventId,
    });
    detailsSent = true;
  }
</script>

<PageTitle title={String(page.status)} />

<main class="error-page" aria-labelledby="error-title">
  <div class="error-content">
    <p class="error-code" aria-hidden="true">{page.status}</p>
    <h1 id="error-title">{page.error?.message ?? i18n.t('errors.pageTitle')}</h1>

    {#if crash}
      <p class="crash-note">
        {eventId === undefined ? i18n.t('errors.crashUnreported') : i18n.t('errors.crashReported')}
      </p>

      {#if detailsSent}
        <p class="crash-note">{i18n.t('errors.detailsThanks')}</p>
      {:else}
        <TextArea
          bind:value={details}
          rows={3}
          aria-label={i18n.t('errors.detailsLabel')}
          placeholder={i18n.t('errors.detailsPlaceholder')}
        />
        {#if eventId !== undefined}
          <Button size="medium" disabled={details.trim() === ''} onclick={sendDetails}>
            {i18n.t('errors.sendDetails')}
          </Button>
        {/if}
      {/if}

      <div class="actions">
        {#if reportTarget()}
          <Button size="medium" onclick={reportCrash}>{i18n.t('errors.reportIssue')}</Button>
        {/if}
        <Button size="medium" onclick={copyError}>
          {copied ? i18n.t('common.copied') : i18n.t('common.copy')}
        </Button>

        {#if core}
          <Button size="medium" loading={recovering} onclick={() => void recover(clearCache)}>
            {i18n.t('errors.clearCache')}
          </Button>
          <Button
            size="medium"
            variant="danger"
            disabled={recovering}
            onclick={() => {
              confirmingReset = true;
            }}
          >
            {i18n.t('errors.resetData')}
          </Button>
        {/if}
      </div>

      {#if recoveryFailed}
        <p class="crash-note" role="alert">{i18n.t('errors.resetDataFailed')}</p>
      {/if}

      {#if page.error?.stack}
        <details class="stack">
          <summary>{i18n.t('errors.showStack')}</summary>
          <pre>{page.error.stack}</pre>
        </details>
      {/if}
    {/if}

    <Button class="error-reload" variant="primary" size="medium" onclick={reloadApp}>
      {i18n.t('common.reload')}
    </Button>
  </div>
</main>

<ConfirmDialog
  bind:open={confirmingReset}
  title={i18n.t('errors.resetDataTitle')}
  description={i18n.t('errors.resetDataDescription')}
  confirmLabel={i18n.t('errors.resetData')}
  busy={recovering}
  onConfirm={() => void recover(resetAppData)}
/>

<style>
  .error-page {
    align-items: center;
    background: var(--surface-container);
    color: var(--surface-on-container);
    display: flex;
    justify-content: center;
    min-height: 100dvh;
    padding: var(--page-gutter);
  }

  .error-content {
    --error-code-size: clamp(4rem, 16vw, 8rem);

    align-items: center;
    display: flex;
    flex-direction: column;
    gap: var(--space-400);
    max-width: 32rem;
    text-align: center;
    width: 100%;
  }

  .error-code {
    color: var(--primary-main);
    font-size: var(--error-code-size);
    font-weight: var(--font-weight-bold);
    line-height: 0.9;
    margin: 0;
  }

  .error-content h1 {
    font-size: var(--font-size-heading);
    line-height: var(--line-height-heading);
    margin: 0;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-200);
    justify-content: center;
  }

  .crash-note {
    color: var(--surface-var-on-container);
    margin: 0;
  }

  .error-content :global(.text-area) {
    width: 100%;
  }

  .stack {
    text-align: start;
    width: 100%;
  }

  .stack pre {
    background: var(--surface-container-active);
    border-radius: var(--radius);
    margin: var(--space-200) 0 0;
    max-height: 12rem;
    overflow: auto;
    overflow-wrap: anywhere;
    padding: var(--space-300);
    white-space: pre-wrap;
  }

  :global(.error-reload) {
    min-width: 8rem;
  }
</style>
