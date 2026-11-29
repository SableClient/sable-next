<script lang="ts">
  import WarningIcon from 'phosphor-svelte/lib/WarningIcon';
  import XIcon from 'phosphor-svelte/lib/XIcon';

  import { i18n } from '#lib/i18n.js';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';
  import type { SearchToken } from './search-query';

  interface Props {
    chip: SearchToken;
    label: string;
    unresolved: boolean;
    onEdit: () => void;
    onRemove: () => void;
  }

  let { chip, label, unresolved, onEdit, onRemove }: Props = $props();

  let filter = $derived(`${chip.negated ? '-' : ''}${chip.operator}:${label}`);
</script>

<li class={['chip', { negated: chip.negated, unresolved }]}>
  <button
    class="chip-edit"
    type="button"
    aria-label={i18n.t('search.editFilter', { filter })}
    onclick={onEdit}
  >
    {#if unresolved}<WarningIcon />{/if}
    <span class="chip-operator">{chip.negated ? '-' : ''}{chip.operator}:</span>
    <span class="chip-value">{label}</span>
    {#if unresolved}
      <span class="screen-reader-only">{i18n.t('search.chipUnresolved')}</span>
    {/if}
  </button>
  <IconButton
    variant="ghost"
    size="small"
    class="chip-remove"
    label={i18n.t('search.removeFilter', { filter })}
    onclick={onRemove}
  >
    <XIcon />
  </IconButton>
</li>

<style>
  .chip {
    align-items: center;
    background: var(--sec-container);
    border: var(--border-width) solid var(--sec-container-line);
    border-radius: var(--radius-pill);
    color: var(--sec-on-container);
    display: inline-flex;
    font-size: var(--font-size-small);
    gap: var(--space-050);
    max-width: 100%;
    min-width: 0;
    padding-inline-end: var(--space-050);
  }

  .chip-edit {
    align-items: center;
    background: none;
    border: 0;
    border-radius: inherit;
    color: inherit;
    cursor: pointer;
    display: inline-flex;
    font: inherit;
    gap: var(--space-050);
    min-width: 0;
    padding: 0;
    padding-inline-start: var(--space-200);
  }

  .chip-edit:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring);
    outline-offset: var(--focus-ring-offset);
  }

  .chip.negated {
    background: var(--crit-container);
    border-color: var(--crit-container-line);
    color: var(--crit-on-container);
  }

  .chip.unresolved {
    background: var(--warn-container);
    border-color: var(--warn-container-line);
    border-style: dashed;
    color: var(--warn-on-container);
  }

  .chip-operator {
    flex: 0 0 auto;
    opacity: 0.75;
  }

  .chip.unresolved .chip-operator {
    opacity: 1;
  }

  .chip-value {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .chip :global(.chip-remove) {
    --button-height: 1.25rem;
    --button-icon-size: 1em;
    --ghost-hover: var(--sec-container-hover);

    border-radius: var(--radius-pill);
  }

  .chip.negated :global(.chip-remove) {
    --ghost-hover: var(--crit-container-hover);
  }

  .chip.unresolved :global(.chip-remove) {
    --ghost-hover: var(--warn-container-hover);
  }

  @media (pointer: coarse) {
    .chip-edit {
      position: relative;
    }

    .chip-edit::after {
      content: '';
      inset: calc((100% - var(--target-hit)) / 2) 0;
      position: absolute;
    }
  }
</style>
