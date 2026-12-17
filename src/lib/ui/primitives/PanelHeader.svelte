<script lang="ts">
  import { Dialog } from 'bits-ui';

  import type { Snippet } from 'svelte';
  import type { ClassValue } from 'svelte/elements';

  import { rovingFocus } from '#lib/ui/roving-focus.js';
  import CaretRightIcon from 'phosphor-svelte/lib/CaretRightIcon';

  interface Props {
    modal?: boolean;
    class?: ClassValue;
    prefix?: Snippet;
    main?: Snippet<[{ caret?: Snippet }]>;
    suffix?: Snippet;
    /** Makes the suffix a toolbar with this name: one tab stop, arrows move between its controls. */
    suffixToolbarLabel?: string;
    title?: string;
    titleSize?: 'h1' | 'h2';
    subtitle?: string;
    onMainClick?: () => void;
    'data-sable'?: string;
  }

  let {
    modal = false,
    class: className = '',
    prefix,
    main,
    suffix,
    suffixToolbarLabel,
    title = '',
    titleSize = 'h2',
    subtitle = '',
    onMainClick,
    ...rest
  }: Props = $props();

  let mainClasses = $derived([
    'main',
    main || 'no-custom-content',
    !main && subtitle && 'has-subtitle',
  ]);
</script>

{#snippet caret()}
  <CaretRightIcon class="caret" />
{/snippet}

{#snippet mainContent()}
  {#if main}
    {@render main({ caret: onMainClick ? caret : undefined })}
  {:else if title}
    {#if modal}
      <Dialog.Title class="title">{title}</Dialog.Title>
    {:else if titleSize == 'h1'}
      <h1 class="title">{title}</h1>
    {:else}
      <h2 class="title">{title}</h2>
    {/if}
    {#if subtitle}<p class="subtitle">{subtitle}</p>{/if}
  {/if}
{/snippet}

<header class={['panel-header', className]} data-sable="panel-header" {...rest}>
  {#if prefix}
    <div class="prefix">{@render prefix()}</div>
  {/if}
  {#if onMainClick}
    <button type="button" class={mainClasses} onclick={onMainClick}>
      {@render mainContent()}
    </button>
  {:else}
    <div class={mainClasses}>
      {@render mainContent()}
    </div>
  {/if}
  {#if suffix}
    <div
      class="suffix"
      role={suffixToolbarLabel ? 'toolbar' : undefined}
      aria-label={suffixToolbarLabel}
      {@attach suffixToolbarLabel ? rovingFocus() : undefined}
    >
      {@render suffix()}
    </div>
  {/if}
</header>

<style>
  .panel-header {
    align-items: center;
    background: inherit;
    border-bottom: var(--border-width) solid var(--surface-container-line);
    display: flex;
    flex: 0 0 auto;
    gap: var(--space-300);
    min-height: calc(var(--header-height) + var(--edge-inset-top));
    padding: var(--edge-inset-top) var(--page-gutter) 0;
    position: relative;
  }

  .panel-header:has(button.main:active) {
    background-color: var(--surface-container-active);
  }

  .panel-header :global(.caret) {
    color: var(--sec-main);
  }

  .prefix,
  .main,
  .suffix {
    align-items: center;
    display: flex;
    gap: var(--space-150);
  }

  .prefix,
  .suffix {
    flex: 0 0 auto;
    z-index: 2;
  }

  .main {
    flex: 1;
  }

  button.main {
    background: inherit;
    border: none;
    padding: 0;
  }

  button.main::after {
    content: '';
    inset: 0;
    position: absolute;
  }

  .prefix :global(> .icon-button),
  .suffix :global(> .icon-button) {
    flex: 0 0 auto;
  }

  .main.no-custom-content {
    display: grid;
    gap: 0;
    min-width: 0;
  }

  /* :global is needed to match Dialog.Title */
  .main.no-custom-content > :global(.title) {
    font-size: var(--font-size-heading);
    font-weight: bold;
    line-height: var(--line-height-heading);
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .main.no-custom-content.has-subtitle > :global(.title) {
    font-size: var(--font-size-body);
  }

  .main.no-custom-content > .subtitle {
    color: var(--surface-var-on-container);
    font: var(--font-size-body);
    font-size: var(--font-size-small);
    font-weight: normal;
    line-height: var(--line-height-small);
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
