<script lang="ts">
  import { i18n } from '#lib/i18n.js';
  import Button from '#lib/ui/primitives/Button.svelte';
  import EmptyState from '#lib/ui/primitives/EmptyState.svelte';

  interface Props {
    failed: boolean;
    focused: boolean;
    filtered: boolean;
    onRetry?: () => void;
    onBack?: () => void;
    onJumpToLive?: () => void;
  }

  let { failed, focused, filtered, onRetry, onBack, onJumpToLive }: Props = $props();
</script>

{#if failed && focused}
  <EmptyState
    class="timeline-empty"
    title={i18n.t('timeline.focusFailed')}
    description={i18n.t('timeline.focusFailedHint')}
  >
    {#snippet actions()}
      {#if onBack}
        <Button type="button" onclick={onBack}>{i18n.t('common.back')}</Button>
      {/if}
      {#if onJumpToLive}
        <Button type="button" onclick={onJumpToLive}>{i18n.t('timeline.jumpToLatest')}</Button>
      {/if}
    {/snippet}
  </EmptyState>
{:else if failed}
  <EmptyState class="timeline-empty" title={i18n.t('timeline.loadFailed')}>
    {#snippet actions()}
      {#if onRetry}
        <Button onclick={onRetry}>{i18n.t('common.tryAgain')}</Button>
      {/if}
    {/snippet}
  </EmptyState>
{:else}
  <EmptyState
    class="timeline-empty"
    title={filtered ? i18n.t('timeline.allFiltered') : i18n.t('timeline.noMessages')}
    description={filtered ? i18n.t('timeline.allFilteredHint') : undefined}
  />
{/if}
