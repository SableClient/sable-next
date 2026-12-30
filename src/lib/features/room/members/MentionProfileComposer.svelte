<script lang="ts">
  import PaperPlaneRightIcon from 'phosphor-svelte/lib/PaperPlaneRightIcon';

  import { i18n } from '#lib/i18n.js';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';
  import TextInput from '#lib/ui/primitives/TextInput.svelte';

  interface Props {
    draft: string;
    name: string;
    sending: boolean;
    sendError: string | null;
    onSubmit: (event: SubmitEvent) => void;
  }

  let { draft = $bindable(), name, sending, sendError, onSubmit }: Props = $props();

  let messageLabel = $derived(i18n.t('timeline.messageUser', { name }));
  let hasDraft = $derived(draft.trim() !== '');
</script>

<form class="profile-composer" onsubmit={onSubmit}>
  <TextInput
    bind:value={draft}
    class="profile-composer-input"
    placeholder={messageLabel}
    aria-label={messageLabel}
    disabled={sending}
  />
  <IconButton
    label={i18n.t('timeline.sendMessage')}
    variant={hasDraft ? 'primary' : 'secondary'}
    size="small"
    type="submit"
    disabled={sending || !hasDraft}
  >
    <PaperPlaneRightIcon class="mirror-rtl" />
  </IconButton>
</form>
{#if sendError}
  <p class="profile-composer-error" role="status">{sendError}</p>
{/if}

<style>
  .profile-composer {
    align-items: center;
    display: flex;
    gap: var(--space-200);
  }

  .profile-composer :global(.profile-composer-input) {
    flex: 1 1 auto;
    font-size: max(var(--font-size-small), var(--font-size-input-min));
    height: var(--control-height-small);
    min-height: 0;
    min-width: 0;
    padding-block: 0;
  }

  :global(.profile-card-sheet) .profile-composer :global(.profile-composer-input) {
    height: var(--control-height-medium);
  }

  :global(.profile-card-sheet) .profile-composer :global(.icon-button) {
    min-height: var(--control-height-medium);
    width: var(--control-height-medium);
  }

  .profile-composer-error {
    color: var(--crit-main);
    font-size: var(--font-size-small);
    margin: var(--space-200) 0 0;
  }
</style>
