<script lang="ts">
  import ArrowsDownUpIcon from 'phosphor-svelte/lib/ArrowsDownUpIcon';
  import FunnelIcon from 'phosphor-svelte/lib/FunnelIcon';

  import { i18n } from '#lib/i18n.js';
  import {
    MEMBERSHIP_FILTERS,
    MEMBERSHIP_FILTER_LABELS,
    MEMBER_SORTS,
    MEMBER_SORT_LABELS,
    type MembershipFilter,
  } from '#lib/rooms/member-listing.js';
  import { preferences, setPreference } from '#lib/settings/preferences.svelte.js';
  import ActionMenu from '#lib/ui/primitives/ActionMenu.svelte';
  import ActionMenuItem from '#lib/ui/primitives/ActionMenuItem.svelte';
  import PanelHeaderButton from '#lib/ui/primitives/PanelHeaderButton.svelte';
  import TextInput from '#lib/ui/primitives/TextInput.svelte';

  interface Props {
    search: string;
    filter: MembershipFilter;
    membership: boolean;
  }

  type OpenMenu = 'filter' | 'sort' | null;

  let openMenu = $state<OpenMenu>(null);

  let { search = $bindable(), filter = $bindable(), membership }: Props = $props();

  let sort = $derived(preferences.memberSort);
</script>

<div class="controls">
  <TextInput
    bind:value={search}
    class="member-search-input"
    placeholder={i18n.t('timeline.searchMembers')}
    aria-label={i18n.t('timeline.searchMembers')}
  />
  <div class="member-search-buttons">
    {#if membership}
      <ActionMenu
        label={i18n.t('timeline.memberFilter')}
        align="start"
        open={openMenu === 'filter'}
        onOpenChange={(value) => {
          openMenu = value ? 'filter' : null;
        }}
      >
        {#snippet trigger({ props })}
          <PanelHeaderButton
            {...props}
            class="control-button selection-open"
            label={`${i18n.t('timeline.memberFilter')}: ${i18n.t(MEMBERSHIP_FILTER_LABELS[filter])}`}
            data-active={filter !== 'join'}
          >
            <FunnelIcon />
          </PanelHeaderButton>
        {/snippet}
        {#each MEMBERSHIP_FILTERS as option (option)}
          <ActionMenuItem
            checked={filter === option}
            onSelect={() => {
              filter = option;
            }}
          >
            <span class="menu-check" aria-hidden="true">{filter === option ? '✓' : ''}</span>
            <span>{i18n.t(MEMBERSHIP_FILTER_LABELS[option])}</span>
          </ActionMenuItem>
        {/each}
      </ActionMenu>
    {/if}
    <ActionMenu
      label={i18n.t('timeline.memberSort')}
      align="start"
      open={openMenu === 'sort'}
      onOpenChange={(value) => {
        openMenu = value ? 'sort' : null;
      }}
    >
      {#snippet trigger({ props })}
        <PanelHeaderButton
          {...props}
          class="control-button selection-open"
          label={`${i18n.t('timeline.memberSort')}: ${i18n.t(MEMBER_SORT_LABELS[sort])}`}
          data-active={sort !== 'name-asc'}
        >
          <ArrowsDownUpIcon />
        </PanelHeaderButton>
      {/snippet}
      {#each MEMBER_SORTS as option (option)}
        <ActionMenuItem
          checked={sort === option}
          onSelect={() => {
            setPreference('memberSort', option);
          }}
        >
          <span class="menu-check" aria-hidden="true">{sort === option ? '✓' : ''}</span>
          <span>{i18n.t(MEMBER_SORT_LABELS[option])}</span>
        </ActionMenuItem>
      {/each}
    </ActionMenu>
  </div>
</div>

<style>
  .controls {
    align-items: center;
    display: grid;
    position: relative;
  }

  .controls :global(.control-button[data-active='true']) {
    color: var(--primary-main);
  }

  :global(.member-search-input) {
    --form-control-container: var(--surface-container);
    --form-control-container-line: var(--surface-container-line);
    --form-control-color: var(--surface-on-container);

    border: var(--border-width) solid var(--surface-container-line);
    border-radius: var(--radius);
    flex: 1 1 auto;
    min-height: 2.25rem;
    min-width: 0;
    padding: 0 var(--space-300);
    padding-inline-end: calc(2 * (var(--control-padding-300) + var(--icon-size-small)));
    width: auto;
  }

  .member-search-buttons {
    align-items: center;
    background: transparent;
    border: 0;
    display: flex;
    height: 100%;
    inset-inline-end: var(--space-200);
    justify-content: center;
    padding: 0;
    position: absolute;
    top: 0;
    width: calc(2 * (var(--control-padding-200) + var(--icon-size-small)));
  }
</style>
