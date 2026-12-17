<script lang="ts">
  import type {
    KeywordNotificationView,
    MentionNotificationModeView,
  } from '#src/generated/protocol';
  import PlusIcon from 'phosphor-svelte/lib/PlusIcon';
  import TrashIcon from 'phosphor-svelte/lib/TrashIcon';
  import { SvelteSet } from 'svelte/reactivity';

  import { useCoreClient } from '#lib/core/context.js';
  import { i18n } from '#lib/i18n.js';
  import SettingsAnchorLink from '#lib/ui/primitives/SettingsAnchorLink.svelte';
  import Alert from '#lib/ui/primitives/Alert.svelte';
  import Button from '#lib/ui/primitives/Button.svelte';
  import ConfirmDialog from '#lib/ui/primitives/ConfirmDialog.svelte';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';
  import Select from '#lib/ui/primitives/Select.svelte';
  import Spinner from '#lib/ui/primitives/Spinner.svelte';
  import { restartFieldKeyboard } from '#lib/ui/keyboard-reset.js';
  import TextInput from '#lib/ui/primitives/TextInput.svelte';
  import { Loader } from '#lib/ui/loader.svelte.js';
  import { settingsChanges } from '#lib/features/notifications/notifications.svelte.js';
  import '#lib/ui/primitives/settings-row.css';

  const core = useCoreClient();

  let alive = true;
  const modes: MentionNotificationModeView[] = ['off', 'notify', 'loud'];
  const modeLabels: Record<MentionNotificationModeView, string> = {
    off: 'settings.mentionsOff',
    notify: 'settings.mentionsNotify',
    loud: 'settings.mentionsLoud',
  };

  const keywordLoader = new Loader(
    async () => uniqueKeywords(await core.rpc.notifications.keywords()),
    {
      reloadOn: () => settingsChanges.version,
      onError: (cause) => console.warn('[sable notifications] loading keywords failed', cause),
    }
  );
  let keywords = $derived(keywordLoader.data ?? []);
  let loading = $derived(keywordLoader.loading);
  let draft = $state('');
  let draftField: HTMLInputElement | undefined;
  let adding = $state(false);
  let removingKeyword = $state<string | null>(null);
  let pendingRemoval = $state<string | null>(null);
  let actionError = $state<string | null>(null);
  let error = $derived(
    actionError ?? (keywordLoader.failed ? 'settings.notificationKeywordsLoadFailed' : null)
  );

  const trimmedDraft = $derived(draft.trim());
  const canAdd = $derived(
    trimmedDraft !== '' && !keywords.some((entry) => entry.keyword === trimmedDraft)
  );

  function uniqueKeywords(next: KeywordNotificationView[]): KeywordNotificationView[] {
    const seen = new SvelteSet<string>();
    return next.filter((entry) => {
      if (seen.has(entry.keyword)) return false;
      seen.add(entry.keyword);
      return true;
    });
  }

  function commit(next: KeywordNotificationView[]): void {
    keywordLoader.set(uniqueKeywords(next));
  }

  async function reload(): Promise<void> {
    await keywordLoader.load();
  }

  $effect(() => () => {
    alive = false;
  });

  async function addKeyword(): Promise<void> {
    const keyword = trimmedDraft;
    if (keyword === '' || keywords.some((entry) => entry.keyword === keyword)) return;

    adding = true;
    actionError = null;
    try {
      await core.rpc.notifications.addKeyword({ keyword });
      if (!alive) return;
      draft = '';
      restartFieldKeyboard(draftField);
      commit(
        [...keywords, { keyword, mode: 'notify' as const }].sort((left, right) =>
          left.keyword.localeCompare(right.keyword)
        )
      );
    } catch (cause) {
      console.warn('[sable notifications] adding a keyword failed', cause);
      if (alive) actionError = 'settings.notificationKeywordsAddFailed';
    } finally {
      if (alive) adding = false;
    }
  }

  async function removeKeyword(keyword: string): Promise<void> {
    removingKeyword = keyword;
    actionError = null;
    try {
      await core.rpc.notifications.removeKeyword({ keyword });
      if (!alive) return;
      commit(keywords.filter((existing) => existing.keyword !== keyword));
    } catch (cause) {
      console.warn('[sable notifications] removing a keyword failed', cause);
      if (alive) actionError = 'settings.notificationKeywordsRemoveFailed';
    } finally {
      if (alive) removingKeyword = null;
    }
  }

  async function setMode(keyword: string, mode: MentionNotificationModeView): Promise<void> {
    actionError = null;
    commit(keywords.map((entry) => (entry.keyword === keyword ? { keyword, mode } : entry)));
    try {
      await core.rpc.notifications.setKeywordMode({ keyword, mode });
    } catch (cause) {
      console.warn('[sable notifications] changing a keyword failed', cause);
      if (!alive) return;
      actionError = 'settings.notificationKeywordsModeFailed';
      await reload();
    }
  }

  async function confirmRemoval(): Promise<void> {
    const keyword = pendingRemoval;
    if (keyword === null) return;
    await removeKeyword(keyword);
    pendingRemoval = null;
  }
</script>

<section class="keywords settings-form" aria-labelledby="notification-keywords">
  <div class="settings-heading-row">
    <h3 id="notification-keywords" data-settings-outline>
      {i18n.t('settings.notificationKeywords')}
    </h3>
    <SettingsAnchorLink anchor="notification-keywords" />
  </div>
  <p class="hint settings-description">{i18n.t('settings.notificationKeywordsHint')}</p>

  {#if error}
    <Alert variant="warning" role="status">
      <p>{i18n.t(error)}</p>
    </Alert>
  {/if}

  {#if loading}
    <p class="settings-empty"><Spinner small label={i18n.t('a11y.loading')} /></p>
  {:else if keywords.length === 0 && error !== 'settings.notificationKeywordsLoadFailed'}
    <p class="settings-empty">{i18n.t('settings.notificationKeywordsEmpty')}</p>
  {:else}
    <ul class="settings-item-list">
      {#each keywords as { keyword, mode } (keyword)}
        <li>
          <span class="settings-item-text">{keyword}</span>
          <Select
            class="settings-item-control"
            aria-label={i18n.t('settings.notificationKeywordsMode', { keyword })}
            value={mode}
            items={modes.map((option) => ({ value: option, label: i18n.t(modeLabels[option]) }))}
            onValueChange={(value) => {
              void setMode(keyword, value as MentionNotificationModeView);
            }}
          />
          <IconButton
            variant="subtle"
            size="large"
            disabled={removingKeyword === keyword}
            label={i18n.t('settings.notificationKeywordsRemove', { keyword })}
            onclick={() => {
              pendingRemoval = keyword;
            }}
          >
            <TrashIcon />
          </IconButton>
        </li>
      {/each}
    </ul>
  {/if}

  <form
    class="keyword-form"
    onsubmit={(event) => {
      event.preventDefault();
      void addKeyword();
    }}
  >
    <div class="field">
      <label for="notification-keyword-draft">{i18n.t('settings.notificationKeywordsLabel')}</label>
      <div class="keyword-input-row">
        <TextInput
          id="notification-keyword-draft"
          bind:value={draft}
          {@attach (node: HTMLInputElement) => {
            draftField = node;
          }}
          placeholder={i18n.t('settings.notificationKeywordsPlaceholder')}
          autocomplete="off"
          spellcheck="false"
        />
        <Button type="submit" size="small" disabled={!canAdd || adding} loading={adding}>
          <PlusIcon />
          {i18n.t('common.add')}
        </Button>
      </div>
    </div>
  </form>
</section>

<ConfirmDialog
  open={pendingRemoval !== null}
  onOpenChange={(next: boolean) => {
    if (!next && removingKeyword === null) pendingRemoval = null;
  }}
  title={i18n.t('settings.notificationKeywordsConfirm', { keyword: pendingRemoval ?? '' })}
  confirmLabel={i18n.t('common.remove')}
  busy={removingKeyword !== null}
  onConfirm={() => void confirmRemoval()}
/>

<style>
  .field {
    display: grid;
    gap: var(--space-200);
  }

  .keyword-input-row {
    display: flex;
    flex-direction: column;
    gap: var(--space-300);
  }

  .keyword-input-row :global(.text-input) {
    width: 100%;
  }

  @media (width >= 32rem) {
    .keyword-input-row {
      flex-direction: row;
    }

    .keyword-input-row :global(.text-input) {
      flex: 1;
      min-width: 0;
      width: auto;
    }

    .keyword-input-row :global(.btn) {
      flex: none;
      white-space: nowrap;
    }
  }
</style>
