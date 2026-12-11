<script lang="ts">
  import type { ClassValue } from 'svelte/elements';
  import type { Snippet } from 'svelte';
  import { hasPageMeta, usePageMeta } from '#lib/core/page-meta.js';
  import PageTitle from './PageTitle.svelte';

  type Props = {
    title: string;
    showHeader?: boolean;
    description?: string;
    eyebrow?: string;
    titleId?: string;
    class?: ClassValue;
    actions?: Snippet;
    children?: Snippet;
    density?: 'default' | 'compact';
    maxWidth?: string;
  };

  const uid = $props.id();
  let {
    title,
    showHeader = true,
    description,
    eyebrow,
    titleId = uid,
    class: className = '',
    actions,
    children,
    density = 'default',
    maxWidth,
  }: Props = $props();

  const pageMeta = hasPageMeta() ? usePageMeta() : null;

  $effect(() => {
    if (pageMeta) pageMeta.title = title;
  });
</script>

<PageTitle {title} />

<main
  class={['app-page-shell', `app-page-shell-${density}`, className]}
  style:--page-max-width={maxWidth}
>
  {#if showHeader}
    <header class="app-page-header">
      <div>
        {#if eyebrow}<p class="app-page-eyebrow">{eyebrow}</p>{/if}
        <h1 id={titleId}>{title}</h1>
        {#if description}<p>{description}</p>{/if}
      </div>
      {#if actions}<div class="app-page-actions">{@render actions()}</div>{/if}
    </header>
  {/if}
  {@render children?.()}
</main>

<style>
  @media (pointer: fine) {
    .app-page-shell {
      user-select: text;
    }
  }

  .app-page-shell {
    --page-padding: var(--space-400);

    overflow: auto;
    padding: var(--page-padding);
    padding-inline: max(
      var(--page-padding),
      calc((100% - var(--page-max-width)) / 2 + var(--page-padding))
    );
    width: 100%;
  }

  .app-page-header {
    align-items: stretch;
    flex-direction: column;
    margin-bottom: var(--page-gutter);
  }

  .app-page-header h1 {
    font-size: var(--font-size-heading);
    line-height: var(--line-height-heading);
    margin: 0;
  }

  .app-page-header p {
    color: var(--surface-var-on-container);
    margin: var(--space-200) 0 0;
    max-width: 65ch;
  }

  .app-page-header > div:first-child {
    min-width: 0;
  }

  .app-page-eyebrow {
    color: var(--primary-main);
    font-size: var(--font-size-small);
    font-weight: var(--font-weight-500);
    letter-spacing: 0.08em;
    margin: 0 0 var(--space-200);
    text-transform: uppercase;
  }

  .app-page-header,
  .app-page-actions {
    display: flex;
    gap: var(--space-400);
    justify-content: space-between;
  }

  .app-page-actions {
    align-items: center;
  }

  .app-page-shell-compact .app-page-header {
    align-items: center;
    flex-direction: row;
    margin-bottom: var(--space-400);
  }

  @media (width >= 42rem) {
    .app-page-header {
      align-items: center;
      flex-direction: row;
    }

    .app-page-shell {
      --page-padding: var(--space-500);
    }
  }
</style>
