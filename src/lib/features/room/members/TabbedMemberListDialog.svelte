<script lang="ts" generics="T">
  import type { Snippet } from 'svelte';

  import type { MemberView } from '#src/generated/protocol';

  import { i18n } from '#lib/i18n.js';
  import Button from '#lib/ui/primitives/Button.svelte';
  import ResponsiveDialog from '#lib/ui/primitives/ResponsiveDialog.svelte';

  import MemberIdentityRow from './MemberIdentityRow.svelte';

  interface Props {
    open?: boolean;
    title: string;
    tabs: readonly T[];
    tabKey: (tab: T) => string;
    userIds: (tab: T) => readonly string[];
    members: readonly MemberView[];
    active?: string;
    onMemberProfile?: (userId: string, anchor: HTMLElement) => void;
    tab: Snippet<[T]>;
    tabDetail?: Snippet<[T]>;
    memberAction?: Snippet<[T, string]>;
  }

  let {
    open = $bindable(false),
    title,
    tabs,
    tabKey,
    userIds,
    members,
    active = $bindable(),
    onMemberProfile,
    tab,
    tabDetail,
    memberAction,
  }: Props = $props();
  let selected = $derived<T | undefined>(tabs.find((item) => tabKey(item) === active) ?? tabs[0]);
</script>

<ResponsiveDialog bind:open label={title} closeLabel={i18n.t('timeline.closeMemberList')}>
  {#snippet children(desktop)}
    <div class={['member-list-dialog', { sheet: !desktop }]}>
      <h2>{title}</h2>
      <div class="tabs" role="tablist" aria-label={title}>
        {#each tabs as item (tabKey(item))}
          <Button
            size="small"
            variant="ghost"
            class="member-list-tab choice"
            role="tab"
            aria-selected={selected !== undefined && tabKey(item) === tabKey(selected)}
            onclick={() => {
              active = tabKey(item);
            }}
          >
            {@render tab(item)}
            {userIds(item).length}
          </Button>
        {/each}
      </div>
      {#if selected !== undefined}
        {@render tabDetail?.(selected)}
        <ul>
          {#each userIds(selected) as userId (userId)}
            <li>
              <MemberIdentityRow {userId} {members} onProfile={onMemberProfile} />
              {@render memberAction?.(selected, userId)}
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  {/snippet}
</ResponsiveDialog>

<style>
  .member-list-dialog {
    display: grid;
    gap: var(--space-300);
    width: min(24rem, calc(100vw - 2rem));
  }

  .member-list-dialog.sheet {
    padding: 0 var(--space-400);
    width: auto;
  }

  h2 {
    font-size: var(--font-size-heading);
    margin: 0;
  }

  .tabs {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-100);
  }

  :where(.tabs) :global(.member-list-tab) {
    align-items: center;
    background: var(--surface-var-container);
    border: var(--border-width) solid var(--surface-var-container-line);
    border-radius: var(--radius-pill);
    color: inherit;
    cursor: pointer;
    display: flex;
    font: inherit;
    font-size: var(--font-size-small);
    gap: var(--space-100);
    padding: var(--space-050) var(--space-200);
  }

  :where(.tabs) :global(.member-list-tab em) {
    font-style: normal;
  }

  ul {
    display: grid;
    gap: var(--space-200);
    list-style: none;
    margin: 0;
    max-height: 16rem;
    overflow: hidden auto;
    padding: 0;
  }

  li {
    align-items: center;
    display: flex;
    gap: var(--space-200);
  }

  li > :global(.member-identity-row) {
    flex: 1;
    width: auto;
  }
</style>
