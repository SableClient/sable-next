<script lang="ts">
  import { untrack } from 'svelte';
  import { currentLocale, i18n } from '#lib/i18n.js';
  import {
    fittingPillCount,
    formatPronouns,
    pronounPillLength,
    pronounPillLimit,
    visiblePronouns,
  } from '#lib/personas/pronouns.js';
  import { preferences } from '#lib/settings/preferences.svelte.js';
  import Tooltip from '#lib/ui/primitives/Tooltip.svelte';
  import type { ClassValue, HTMLAttributes } from 'svelte/elements';
  import type { PronounView } from '#src/generated/protocol';

  type Props = Omit<HTMLAttributes<HTMLSpanElement>, 'class' | 'children'> & {
    class?: ClassValue;
    pillClass?: ClassValue;
    pronouns: readonly PronounView[];
    showAll?: boolean;
  };

  let {
    class: className = '',
    pillClass = '',
    pronouns,
    showAll = false,
    ...rest
  }: Props = $props();

  let splitPronouns = $derived(
    visiblePronouns(pronouns, {
      language: currentLocale(),
      filterByLanguage: preferences.filterPronounsByLanguage,
      limit: showAll ? Number.POSITIVE_INFINITY : pronounPillLimit(preferences.pronounPillLimit),
      maxLength: pronounPillLength(preferences.pronounPillLength),
    })
  );

  let container = $state<HTMLElement>();
  let sizer = $state<HTMLElement>();
  const pillWidths = $state<(number | undefined)[]>([]);
  let probeWidth = $state<number>();
  let room = $state.raw<{ width: number; gap: number }>();
  let measuredBox: Box;

  let fitted = $derived.by(() => {
    if (showAll || !room || probeWidth === undefined) return Number.POSITIVE_INFINITY;
    const widths: number[] = [];
    for (let index = 0; index < splitPronouns.visible.length; index++) {
      const width = pillWidths[index];
      if (width === undefined) return Number.POSITIVE_INFINITY;
      widths.push(width);
    }
    return fittingPillCount(
      widths,
      probeWidth,
      room.gap,
      room.width,
      splitPronouns.overflow.length > 0
    );
  });
  let total = $derived(splitPronouns.visible.length + splitPronouns.overflow.length);
  let shown = $derived(Math.min(fitted, splitPronouns.visible.length));
  let empty = $derived(shown === 0);
  let hidden = $derived([...splitPronouns.visible.slice(shown), ...splitPronouns.overflow]);
  let probeLabel = $derived(i18n.t('timeline.morePronouns', { count: total }));

  type Box = ResizeObserverSize[] | null | undefined;

  function inlineSize(box: Box): number {
    return box?.[0]?.inlineSize ?? 0;
  }

  function measureRoom(box: Box): void {
    measuredBox = box;
    if (!container) return;
    const pulledIn = Math.min(
      0,
      Number.parseFloat(getComputedStyle(container).marginInlineStart) || 0
    );
    room = {
      width: inlineSize(box) + pulledIn + 0.5,
      gap: sizer ? Number.parseFloat(getComputedStyle(sizer).columnGap) || 0 : 0,
    };
  }

  $effect(() => {
    void empty;
    untrack(() => {
      if (measuredBox) measureRoom(measuredBox);
    });
  });
</script>

{#if splitPronouns.visible.length > 0}
  <span
    {...rest}
    class={['pronoun-pill-container', { empty, all: showAll }, className]}
    bind:this={container}
    bind:borderBoxSize={null, measureRoom}
  >
    {#if !showAll}
      <span class="pronoun-pill-sizer" aria-hidden="true" bind:this={sizer}>
        {#each splitPronouns.visible as pronoun, index (index)}
          <span
            class="pronoun-pill"
            lang={pronoun.language ?? undefined}
            data-text={pronoun.summary}
            bind:borderBoxSize={null, (box) => (pillWidths[index] = inlineSize(box))}
          ></span>
        {/each}
      </span>
      <span
        class="pronoun-pill pronoun-pill-probe"
        aria-hidden="true"
        data-text={probeLabel}
        bind:borderBoxSize={null, (box) => (probeWidth = inlineSize(box))}
      ></span>
    {/if}
    <span class="pronoun-pill-row">
      {#each splitPronouns.visible.slice(0, shown) as pronoun, index (index)}
        <span class={['pronoun-pill', pillClass]} lang={pronoun.language ?? undefined}>
          {pronoun.summary}
        </span>
      {/each}
      {#if shown > 0 && hidden.length > 0}
        <Tooltip label={formatPronouns(hidden)}>
          {#snippet trigger({ props })}
            <span {...props} class={['pronoun-pill', pillClass]}>
              {i18n.t('timeline.morePronouns', { count: hidden.length })}
            </span>
          {/snippet}
        </Tooltip>
      {/if}
    </span>
  </span>
{/if}

<style>
  .pronoun-pill-container {
    display: inline-grid;
    font-size: var(--font-size-x-small);
    height: 1rem;
    line-height: 1rem;
    min-width: 0;
    overflow: hidden;
    position: relative;
  }

  /* Still measured, but its leftover space moves to the end of the row. */
  .pronoun-pill-container.empty {
    order: 1;
  }

  .pronoun-pill-sizer,
  .pronoun-pill-row {
    display: flex;
    gap: var(--space-050);
    grid-area: 1 / 1;
    min-width: 0;
    white-space: nowrap;
  }

  .pronoun-pill-container.all {
    height: auto;
  }

  .pronoun-pill-container.all .pronoun-pill-row {
    flex-wrap: wrap;
  }

  .pronoun-pill-sizer {
    overflow: hidden;
    pointer-events: none;
    visibility: hidden;
  }

  .pronoun-pill-probe {
    pointer-events: none;
    position: absolute;
    visibility: hidden;
  }

  .pronoun-pill {
    background: var(--pronoun-pill-ground, var(--surface-container));
    border-radius: var(--radii-0);
    display: block;
    flex: none;
    padding: 0 var(--space-100);
    white-space: nowrap;
  }

  .pronoun-pill[data-text]::before {
    content: attr(data-text);
  }

  .pronoun-pill-row > :first-child {
    border-end-start-radius: var(--radii-pill);
    border-start-start-radius: var(--radii-pill);
  }

  .pronoun-pill-row > :last-child {
    border-end-end-radius: var(--radii-pill);
    border-start-end-radius: var(--radii-pill);
  }
</style>
