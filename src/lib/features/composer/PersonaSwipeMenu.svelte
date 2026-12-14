<script lang="ts">
  import { scrollHint } from '#lib/ui/scroll-hint.js';
  import Tooltip from '#lib/ui/primitives/Tooltip.svelte';
  import CheckIcon from 'phosphor-svelte/lib/CheckIcon';
  import ProhibitIcon from 'phosphor-svelte/lib/ProhibitIcon';

  import type {
    PersonaSelectionView,
    PersonaView,
    PersonaAlternateAvatarView,
  } from '#src/generated/protocol';
  import { preferences } from '#lib/settings/preferences.svelte.js';

  import { i18n } from '#lib/i18n.js';
  import { filterPersonas } from '#lib/personas/persona.js';
  import Avatar from '#lib/ui/primitives/Avatar.svelte';
  import { nameColorOnDark, nameColorOnLight } from '#lib/ui/primitives/readable-color.js';

  import '#lib/features/room/members/sender-identity.css';
    import { hover } from '@testing-library/user-event/dist/cjs/setup/directApi.js';
    import { onMount } from 'svelte';
    import { CaretUpIcon, CaretDownIcon } from 'phosphor-svelte';

  type SwipeButtonVariants = {
    type: 'persona';
    personaId: string | null;
  } | { type: 'scrollUp' } | { type: 'scrollDown' };

  interface Props {
    personas: readonly PersonaView[];
    selected: PersonaSelectionView | null;
    variant?: 'popover' | 'sheet';
    onChoose: (persona: PersonaView | null) => void;
    onCancel: () => void;
    touchEvt: Touch | undefined;
    onAlternateAvatarChoose: (
      alternateAvatar: PersonaAlternateAvatarView | null,
      persona: PersonaView
    ) => void;
    account?: { id: string; name: string; avatarUrl: string | null } | null;
  }

  let {
    personas,
    selected,
    variant,
    onChoose,
    onCancel,
    onAlternateAvatarChoose,
    touchEvt = undefined,
    account = null,
  }: Props = $props();
  let accountLabel = $derived(
    account
      ? i18n.t('personas.pickerAccount', { name: account.name })
      : i18n.t('personas.pickerOffGlobal')
  );
  const query = $state('');
  let grid = true;
  let alternateAvatarAvailable = $derived(
    selected !== null &&
      (personas.find((persona) => persona.id === selected.persona_id)?.alternate_avatars ?? [])
        .length > 0
  );
  let alternateAvatarMode = $derived(
    preferences.personaAlternateAvatar && alternateAvatarAvailable
  );
  let filteredPersonas = $derived(
    personas.filter((persona) => persona.id !== selected?.persona_id)
  );

  let menuEl = $state.raw<HTMLDivElement | undefined>(undefined);
  let scrollEl = $state.raw<HTMLUListElement | undefined>(undefined);
  let scrollEnd = $state.raw<HTMLDivElement | undefined>(undefined);

  let scrollTop = $state<number>(0);
  let scrollPosition = $state<'bottom' | 'top' | number | null>('bottom');

  $effect(() => {
    if (!scrollEl) {scrollPosition = null; return;}

    if (Math.abs(scrollEl.scrollHeight - scrollEl.clientHeight + scrollTop) <= 5) {
      scrollPosition = 'top';
    } else if (Math.abs(scrollTop) < 1.0) {
      scrollPosition = 'bottom';
    } else {
      scrollPosition = scrollTop;
    }
    scrollEl
scrollPosition === 'bottom' ? 'top' : 'bottom'  })

  $effect(() => {
    scrollEnd?.scrollIntoView({ behavior: "instant", block: "end" });
  })

  const getButtons = (element: Element) => {
    const el = element as HTMLElement;
    return el.dataset.swipeButton !== undefined;
  };
  function classifyButton(element: Element): SwipeButtonVariants | null {
    const el = element as HTMLElement;
    if (el.dataset.swipeButtonVariant === 'persona') {
      return { type: 'persona', personaId: el.dataset.personaId ?? null };
    }
    else if (el.dataset.swipeButtonVariant === 'scrollUp') {
      return { type: 'scrollUp' };
    }
    else if (el.dataset.swipeButtonVariant === 'scrollDown') {
      return { type: 'scrollDown' };
    }
    return null;
  }

  let hoveredSwipeButton = $state<SwipeButtonVariants | null>(null);

  let interval = null;
  let dwellTime = 0;

  onMount(() => {
    interval = setInterval(() => {
      if (hoveredSwipeButton?.type !== 'scrollUp' && hoveredSwipeButton?.type !== 'scrollDown') {
        dwellTime = 0;
        return;
      }
      dwellTime++;
      scrollTop = scrollEl?.scrollTop ?? 0;

      const direction = hoveredSwipeButton.type === 'scrollUp' ? -1.0 : 1.0;

      scrollEl?.scrollBy({top: direction * (10 + (2.0 * Math.min(dwellTime, 1000))), behavior: "smooth"})
    }, 100)

  })

  $effect(() => {
    if (touchEvt) {
      const el = document
        .elementsFromPoint(touchEvt.clientX, touchEvt.clientY)
        ?.filter(getButtons)
        .at(0);
      hoveredSwipeButton = el ? classifyButton(el) : null;
    }
  });

  export const onSwipeRelease = () => {
    if (touchEvt) {
      const el = document.elementsFromPoint(touchEvt.clientX, touchEvt.clientY)?.filter(getButtons).at(0) as  HTMLButtonElement | undefined;
      if (el === undefined || classifyButton(el) === null) {
        onCancel();
      }

      if (hoveredSwipeButton === null) {
        return;
      }

      if (hoveredSwipeButton.type === 'persona') {
        const pid = hoveredSwipeButton.personaId;
        onChoose(
          pid
            ? (personas.find((p) => p.id === pid) ?? null)
            : null
        );
      }
    }
  };
</script>

{#snippet gridItem(persona: PersonaView | null)}
  {@const label = persona ? persona.display_name : accountLabel}

  <li>
    <button
      type="button"
      data-swipe-button="true"
      data-swipe-button-variant="persona"
      data-persona-id={persona ? persona.id : null}
      class={[
        'persona-grid-option',
        { selected: persona ? selected?.persona_id === persona.id : !selected },
        {
          hovered: hoveredSwipeButton?.type === 'persona' && (persona
            ? hoveredSwipeButton?.personaId === persona.id
            : hoveredSwipeButton?.personaId === null),
        },
      ]}
      onclick={() => {
        onChoose(persona);
      }}
      aria-label={label}
    >
      <Tooltip {label} side="bottom">
        {#snippet trigger({ props: tip })}
          <div {...tip}>
            {#if persona}
              <Avatar
                id={persona.id}
                src={persona.avatar_url}
                name={persona.display_name}
                size="medium"
              />
            {:else if account}
              <Avatar id={account.id} src={account.avatarUrl} name={account.name} size="medium" />
            {:else}
              <Avatar id={null} size="medium" name={label}><ProhibitIcon /></Avatar>
            {/if}
          </div>
        {/snippet}
      </Tooltip>
    </button>
  </li>
{/snippet}

{#snippet alternateAvatarItem(
  item:
    | { kind: 'alternate'; view: PersonaAlternateAvatarView; persona: PersonaView }
    | { kind: 'main'; view: PersonaView }
)}
  {@const label =
    item.kind === 'alternate'
      ? 'personas.alternateAvatarLabel'
      : (item.view.display_name ?? item.view.id)}

  <li>
    <button
      type="button"
      class={[
        'persona-grid-option',
        {
          selected:
            selected !== null &&
            (item.kind === 'alternate'
              ? selected.alternate_avatar_id === item.view.id
              : selected.alternate_avatar_id === null),
        },
      ]}
      onclick={() => {
        item.kind === 'alternate'
          ? onAlternateAvatarChoose(item.view, item.persona)
          : onAlternateAvatarChoose(null, item.view);
      }}
      aria-label={label}
    >
      <Tooltip {label} side="bottom">
        {#snippet trigger({ props: tip })}
          <div {...tip}>
            <Avatar
              id={item.view.id}
              src={item.view.avatar_url}
              name={item.kind === 'alternate' ? item.view.id : item.view.display_name}
              size="medium"
            />
          </div>
        {/snippet}
      </Tooltip>
    </button>
  </li>
{/snippet}

<div class={['persona-menu', { sheet: variant === 'sheet' }]} bind:this={menuEl}>
  <div
      data-swipe-button="true"
      data-swipe-button-variant="scrollUp"
      class="scrollBtn"
      class:hidden={scrollPosition === 'top'}
  >
      <CaretUpIcon weight="fill"/>
  </div>
  <ul bind:this={scrollEl} class="persona-options grid">
    <scroll-mark aria-hidden="true" bind:this={scrollEnd}></scroll-mark>
    {@render gridItem(null)}
    {#each filteredPersonas as persona, index (`${index}:${persona.id}`)}
    {@render gridItem(persona)}
    {/each}
  </ul>
  <div
      data-swipe-button="true"
      data-swipe-button-variant="scrollDown"
      class="scrollBtn"
      class:hidden={scrollPosition === 'bottom'}>
        <CaretDownIcon weight="fill"/>
  </div>
</div>

<style>
  .persona-menu {
    display: flex;
    flex-direction: column;
    gap: var(--space-200);
    padding-bottom: var(--space-800);
    position: relative;
    height: min(24rem, 60dvh);
  }

  scroll-mark {
      position: absolute;
      bottom: 0;
      border: 1px solid transparent;
  }

  .persona-menu.sheet {
    padding: var(--space-050);
  }

  .persona-toolbar {
    display: flex;
    gap: var(--space-200);
  }

  .persona-menu.sheet .persona-toolbar {
    padding: 0 var(--space-250);
  }

  .persona-toolbar :global(> button) {
    flex: 0 0 auto;

    --button-height: var(--control-height-400);
  }

  .persona-toolbar.alternate-avatar {
    justify-content: end;
  }

  .persona-options {
    display: flex;
    flex-flow: column nowrap;
    height: auto;
    list-style: none;
    margin: 0;
    min-height: 0;
    overflow-y: auto;
    padding: 0;
  }

  .persona-options.grid {
    align-content: flex-start;
    display: flex;
    flex-flow: row wrap-reverse;
    gap: var(--space-200);
    padding: var(--space-200);
    padding-block: var(--space-200);

    > * {
      display: flex;
      flex: 1;
      flex-direction: row;
      justify-content: center;
    }
  }

  :global(#persona-search) {
    --form-control-container: var(--surface-container);
    --form-control-container-line: var(--surface-container-line);
    --form-control-color: var(--surface-on-container);

    border: var(--border-width) solid var(--surface-container-line);
    border-radius: var(--radius);
    font: inherit;
    margin-inline: 0;
    padding-block: var(--space-200);
  }

  .persona-grid-option {
    background: none;
    border: 0;
    border-radius: var(--radius);
    padding: 0;
  }

  .persona-grid-option:hover {
    outline: var(--focus-ring-width) solid var(--surface-container-line);
    outline-offset: var(--focus-ring-offset);
  }

  .persona-grid-option.hovered {
    outline: var(--focus-ring-width) solid var(--primary-main);
    outline-offset: var(--focus-ring-offset);
    transform: scale(1.2);
  }

  .persona-grid-option.selected {
    outline: var(--focus-ring-width) solid var(--primary-main);
    outline-offset: var(--focus-ring-offset);
  }

  .persona-grid-option:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring);
    outline-offset: var(--focus-ring-offset);
  }

  .persona-option {
    align-items: center;
    background: none;
    border: 0;
    border-radius: var(--radius);
    color: inherit;
    cursor: pointer;
    display: flex;
    font: inherit;
    gap: var(--space-300);
    padding: var(--space-200) var(--space-300);
    text-align: start;
    width: 100%;
  }

  .persona-option:hover,
  .persona-option:focus-visible {
    background: var(--surface-var-container);
    color: var(--surface-on-container);
  }

  .persona-option-name {
    flex: 1;
    max-width: none;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .scrollBtn {
    background: var(--overlay);
    border-radius: var(--radius-pill);
    color: white;
    height: 4rem;
    display: flex;
    flex-flow: column nowrap;
    justify-content: center;
    align-items: center;
    opacity: 1;
    transition-property: opacity;
    transition-duration: 100ms;
  }
  .scrollBtn.hidden {
      opacity: 0;
  }
</style>
