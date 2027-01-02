<script lang="ts">
  import type { Component, Snippet } from 'svelte';
  import CaretRightIcon from 'phosphor-svelte/lib/CaretRightIcon';

  import { rovingFocus } from '#lib/ui/roving-focus.js';

  export interface SettingsNavEntry {
    id: string;
    label: string;
    icon: Component;
  }

  export interface SettingsNavGroup {
    id: string;
    label?: string;
    entries: readonly SettingsNavEntry[];
  }

  interface Props {
    entries?: readonly SettingsNavEntry[];
    groups?: readonly SettingsNavGroup[];
    activeId: string | null;
    ariaLabel: string;
    onSelect: (event: MouseEvent, id: string) => void;
    href?: (entry: SettingsNavEntry) => string;
    showChevron?: boolean;
    large?: boolean;
    current?: Snippet<[SettingsNavEntry]>;
    footer?: Snippet;
  }

  const uid = $props.id();
  let {
    entries = [],
    groups,
    activeId,
    ariaLabel,
    onSelect,
    href,
    showChevron = false,
    large = false,
    current,
    footer,
  }: Props = $props();
  let sections = $derived(groups ?? [{ id: 'entries', entries }]);
</script>

<nav
  class="settings-nav-list"
  aria-label={ariaLabel}
  {@attach rovingFocus({ orientation: 'vertical', selector: '.settings-nav-item' })}
>
  {#each sections as group (group.id)}
    {const labelId = $derived(`${uid}-${group.id}`)}
    <div
      class="settings-nav-group"
      role={group.label ? 'group' : undefined}
      aria-labelledby={group.label ? labelId : undefined}
    >
      {#if group.label}
        <p class="settings-nav-group-label" id={labelId}>{group.label}</p>
      {/if}
      {#each group.entries as entry (entry.id)}
        {@render item(entry)}
      {/each}
    </div>
  {/each}
  {#if footer}<div class="settings-nav-group">{@render footer()}</div>{/if}
</nav>

{#snippet item(entry: SettingsNavEntry)}
  {const active = $derived(activeId === entry.id)}
  {const Icon = $derived(entry.icon)}
  {const classes = $derived([
    'settings-nav-item',
    'selection-current',
    'selection-layer',
    { 'settings-nav-item-large': large },
  ])}
  {#if href}
    <!-- eslint-disable svelte/no-navigation-without-resolve -- href() is resolved by the caller -->
    <a
      class={classes}
      href={href(entry)}
      aria-current={active ? 'page' : undefined}
      data-current={active ? 'true' : undefined}
      draggable="false"
      onclick={(event) => onSelect(event, entry.id)}
    >
      <span class="icon" aria-hidden="true"><Icon weight={active ? 'fill' : 'regular'} /></span>
      <span class="label">{entry.label}</span>
      {#if showChevron}
        <span class="chevron" aria-hidden="true">
          <CaretRightIcon class="mirror-rtl" />
        </span>
      {/if}
    </a>
    <!-- eslint-enable svelte/no-navigation-without-resolve -->
  {:else}
    <button
      class={classes}
      type="button"
      aria-current={active ? 'page' : undefined}
      data-current={active ? 'true' : undefined}
      onclick={(event) => onSelect(event, entry.id)}
    >
      <span class="icon" aria-hidden="true"><Icon weight={active ? 'fill' : 'regular'} /></span>
      <span class="label">{entry.label}</span>
    </button>
  {/if}
  {#if active && current}{@render current(entry)}{/if}
{/snippet}

<style>
  .settings-nav-list {
    align-content: start;
    display: grid;
    flex: 1;
    gap: var(--space-050);
    list-style: none;
    margin: 0;
    min-height: 0;
    min-width: 0;
    overflow: hidden auto;
    padding: var(--space-200);
    scrollbar-gutter: stable;
  }

  .settings-nav-group {
    display: grid;
    gap: var(--space-050);
    grid-template-columns: minmax(0, 1fr);
    min-width: 0;
  }

  .settings-nav-group + .settings-nav-group {
    border-top: var(--border-width) solid var(--bg-container-line);
    margin-top: var(--space-200);
    padding-top: var(--space-200);
  }

  .settings-nav-group-label {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
    font-weight: var(--font-weight-bold);
    margin: var(--space-100) 0 var(--space-050);
    padding: 0 var(--space-300);
  }

  .settings-nav-item {
    align-items: center;
    background: transparent;
    border: 0;
    border-radius: var(--radius);
    box-sizing: border-box;
    color: inherit;
    cursor: pointer;
    display: flex;
    font: inherit;
    font-size: var(--font-size-label);
    font-weight: var(--font-weight-500);
    gap: var(--space-300);
    line-height: var(--line-height-small);
    min-height: var(--control-height-medium);
    padding: 0 var(--space-300);
    text-align: start;
    text-decoration: none;
    width: 100%;
  }

  .settings-nav-item-large {
    min-height: var(--control-height-large);
  }

  .settings-nav-item:hover {
    background: var(--bg-container-hover);
  }

  .settings-nav-item:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring);
    outline-offset: 2px;
  }

  .settings-nav-item[aria-current='page'],
  .settings-nav-item[data-current='true'] {
    background: var(--bg-container-active);
    color: var(--bg-on-container);
    font-weight: var(--font-weight-medium);
  }

  .settings-nav-item[aria-current='page']:hover,
  .settings-nav-item[data-current='true']:hover {
    background: var(--bg-container-hover);
    color: var(--bg-on-container);
  }

  .settings-nav-item .icon {
    align-items: center;
    display: flex;
    flex: 0 0 auto;
    justify-content: center;
  }

  .settings-nav-item .icon :global(svg),
  .settings-nav-item .chevron :global(svg) {
    height: var(--icon-size-small);
    width: var(--icon-size-small);
  }

  .settings-nav-item .label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .settings-nav-item .chevron {
    align-items: center;
    color: var(--surface-var-on-container);
    display: flex;
    flex: 0 0 auto;
  }
</style>
