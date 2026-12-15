<script lang="ts">
  import type { ClassValue } from 'svelte/elements';
  import type { Component, Snippet } from 'svelte';

  type Props = {
    eyebrow?: string;
    icon?: Component;
    title: string;
    description?: string;
    titleId?: string;
    class?: ClassValue;
    actions?: Snippet;
    compact?: boolean;
  };

  const uid = $props.id();
  let {
    eyebrow,
    icon: Icon,
    title,
    description,
    titleId = uid,
    class: className = '',
    actions,
    compact,
  }: Props = $props();
</script>

<section class={['empty-state', className, { compact }]} aria-labelledby={titleId}>
  <div class="empty-state-content">
    {#if eyebrow}<p class="empty-state-eyebrow">{eyebrow}</p>{/if}
    {#if Icon}<Icon />{/if}
    <h1 id={titleId}>{title}</h1>
    {#if description}<p class="empty-state-description">{description}</p>{/if}
    {#if actions}<div class="empty-state-actions">{@render actions()}</div>{/if}
  </div>
</section>

<style>
  .empty-state {
    align-items: center;
    display: flex;
    min-height: 100%;
    padding: var(--space-700) var(--page-gutter);
  }

  .empty-state.compact {
    min-height: unset;
    padding: var(--space-500) var(--page-gutter);
  }

  .empty-state :global(svg) {
    color: var(--surface-var-on-container);
    height: var(--icon-size-large);
    margin: 0 0 var(--space-200);
    width: var(--icon-size-large);
  }

  .empty-state-content {
    margin: 0 auto;
    max-width: 28rem;
    text-align: center;
    width: 100%;
  }

  .empty-state-eyebrow {
    color: var(--primary-main);
    font-size: var(--font-size-small);
    font-weight: var(--font-weight-500);
    letter-spacing: 0.08em;
    margin: 0 0 var(--space-200);
    text-transform: uppercase;
  }

  .empty-state h1 {
    font-size: var(--font-size-heading);
    line-height: var(--line-height-heading);
    margin: 0;
  }

  .empty-state-description {
    color: var(--surface-var-on-container);
    margin: var(--space-400) 0 0;
  }

  .empty-state-actions {
    display: grid;
    gap: var(--space-300);
    margin-top: var(--space-500);
  }

  @media (width >= 32rem) {
    .empty-state-actions {
      grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
    }
  }
</style>
