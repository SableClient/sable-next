<script lang="ts">
  import type { MemberView } from '#src/generated/protocol';

  import { i18n } from '#lib/i18n.js';
  import ResponsiveDialog from '#lib/ui/primitives/ResponsiveDialog.svelte';

  import MemberUserList from '../members/MemberUserList.svelte';
  import ReadReceiptTime from './ReadReceiptTime.svelte';

  interface Props {
    open?: boolean;
    readers: readonly string[];
    timestamps?: Readonly<Record<string, number>>;
    members: readonly MemberView[];
    onMemberProfile?: (userId: string, anchor: HTMLElement) => void;
  }

  let {
    open = $bindable(false),
    readers,
    timestamps = {},
    members,
    onMemberProfile,
  }: Props = $props();
</script>

{#snippet content(desktop: boolean)}
  <div class={['receipts-dialog', { sheet: !desktop }]}>
    <h2>{i18n.t('common.readReceipts')}</h2>
    <MemberUserList
      title={i18n.t('common.readReceipts')}
      userIds={readers}
      {members}
      {onMemberProfile}
      showHeader={false}
    >
      {#snippet secondary(userId: string)}
        <ReadReceiptTime timestamp={timestamps[userId]} />
      {/snippet}
    </MemberUserList>
  </div>
{/snippet}

<ResponsiveDialog
  bind:open
  label={i18n.t('common.readReceipts')}
  closeLabel={i18n.t('timeline.closeReadReceipts')}
  children={content}
  expandable
/>

<style>
  .receipts-dialog {
    display: flex;
    flex-direction: column;
    gap: var(--space-300);
    max-height: 28rem;
    min-height: 0;
    width: min(22rem, calc(100vw - 2rem));
  }

  .receipts-dialog.sheet {
    height: calc(16rem - var(--control-height-large) - var(--space-400));
    max-height: none;
    padding: 0 var(--space-400);
    width: auto;
  }

  /* Dragging a collapsed sheet expands it instead of scrolling, so a scrollbar would look usable. */
  :global(.sheet-body.collapsed) .receipts-dialog :global(*) {
    scrollbar-width: none;
  }

  :global(.sheet-body.collapsed) .receipts-dialog :global(*::-webkit-scrollbar) {
    display: none;
  }

  h2 {
    font-size: var(--font-size-heading);
    margin: 0;
  }
</style>
