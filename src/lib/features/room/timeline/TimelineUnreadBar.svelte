<script lang="ts">
  import ArrowUpIcon from 'phosphor-svelte/lib/ArrowUpIcon';
  import CheckIcon from 'phosphor-svelte/lib/CheckIcon';

  import { i18n } from '#lib/i18n.js';
  import Alert from '#lib/ui/primitives/Alert.svelte';
  import Button from '#lib/ui/primitives/Button.svelte';

  interface Props {
    count: number;
    jumping: boolean;
    markingRead: boolean;
    error: 'jump' | 'read' | null;
    onJump: () => void;
    onMarkRead?: () => void;
  }

  let { count, jumping, markingRead, error, onJump, onMarkRead }: Props = $props();
</script>

<div class="unread-float">
  <div class="unread-bar">
    <Button
      class="jump-to-unread"
      variant="ghost"
      loading={jumping}
      disabled={markingRead}
      aria-label={i18n.t('timeline.jumpToUnread')}
      onclick={onJump}
    >
      <ArrowUpIcon />
      <span>
        {count > 0
          ? i18n.t('timeline.unreadCount', { count })
          : i18n.t('timeline.newMessagesUnknown')}
      </span>
      <span class="unread-action">{i18n.t('timeline.jumpToUnread')}</span>
    </Button>
    {#if onMarkRead}
      <Button
        variant="ghost"
        loading={markingRead}
        aria-label={i18n.t('common.markAsRead')}
        onclick={onMarkRead}
      >
        <span class="unread-action">{i18n.t('common.markAsRead')}</span>
        <CheckIcon />
      </Button>
    {/if}
  </div>
  {#if error !== null}
    <Alert variant="critical" role="alert">
      {i18n.t(error === 'jump' ? 'timeline.unreadJumpFailed' : 'timeline.markReadFailed')}
    </Alert>
  {/if}
</div>

<style>
  .unread-float {
    backdrop-filter: var(--timeline-overlay-backdrop, none);
    background: var(--timeline-overlay-container, var(--surface-container));
    inset-block-start: 0;
    inset-inline: 0 var(--timeline-scrollbar-size);
    position: absolute;
    z-index: 2;
  }

  .unread-bar {
    align-items: center;
    background: var(--primary-container);
    color: var(--primary-on-container);
    display: flex;
    flex: none;
    gap: var(--space-100);
    justify-content: space-between;
    padding-inline: var(--space-100);
  }

  .unread-bar :global(.btn) {
    --button-container: transparent;
    --button-line: transparent;
    --button-on-container: var(--primary-on-container);
    --button-container-hover: var(--primary-container-hover);
    --button-container-active: var(--primary-container-active);

    min-width: 0;
    white-space: normal;
  }

  .unread-bar :global(.jump-to-unread) {
    flex: 1;
    justify-content: flex-start;
  }

  .unread-action {
    margin-inline-start: auto;
  }

  @media (--compact-layout) {
    .unread-action {
      display: none;
    }
  }
</style>
