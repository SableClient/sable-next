<script lang="ts">
  import { cubicOut } from 'svelte/easing';
  import { fly } from 'svelte/transition';

  import { i18n } from '#lib/i18n.js';
  import { MOTION_MS, motionMs } from '#lib/ui/motion.js';
  import { suppressBanners } from '#lib/ui/banner-suppression.svelte.js';

  interface Props {
    checked: boolean;
  }

  let { checked = $bindable() }: Props = $props();

  $effect(suppressBanners);
</script>

<div
  class="conversion composer-autocomplete"
  in:fly={{ y: 4, duration: motionMs(MOTION_MS.quick), easing: cubicOut }}
>
  <label>
    <input type="checkbox" bind:checked />
    {i18n.t('composer.convertMatrixLinks')}
  </label>
</div>

<style>
  .conversion {
    background: var(--surface-container);
    border: var(--border-width) solid var(--surface-container-line);
    border-radius: var(--radius);
    bottom: calc(100% + 0.5rem);
    box-shadow: var(--shadow-float);
    color: var(--surface-on-container);
    inset-inline: 0;
    padding: var(--space-200) var(--space-300);
    position: absolute;
    z-index: var(--layer-overlay);
  }

  label {
    align-items: center;
    display: flex;
    font-size: var(--font-size-small);
    gap: var(--space-200);
  }
</style>
