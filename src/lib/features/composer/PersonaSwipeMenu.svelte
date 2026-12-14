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

  type SwipeButtonVariants = {
    type: 'persona';
    personaId: string | null;
  };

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
  let grid = $derived(preferences.personaGrid && !query);
  let alternateAvatarAvailable = $derived(
    selected !== null &&
      (personas.find((persona) => persona.id === selected.persona_id)?.alternate_avatars ?? [])
        .length > 0
  );
  let alternateAvatarMode = $derived(
    preferences.personaAlternateAvatar && alternateAvatarAvailable
  );
  let prefilteredPersonas = $derived(
    personas.filter((persona) => persona.id == selected?.persona_id || !persona.sort_flags?.hidden)
  );
  let filteredPersonas = $derived(
    filterPersonas(query == '' ? prefilteredPersonas : personas, query)
  );

  let menuEl = $state.raw<HTMLDivElement | undefined>(undefined);

  const getButtons = (element: Element) => {
    const el = element as HTMLElement;
    return el.dataset.swipeButton !== undefined;
  };
  function classifyButton(element: Element): SwipeButtonVariants | null {
    const el = element as HTMLElement;
    if (el.dataset.swipeButtonVariant === 'persona') {
      return { type: 'persona', personaId: el.dataset.personaId ?? null };
    }
    return null;
  }

  let hoveredSwipeButton = $state<SwipeButtonVariants | null>(null);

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

      if (hoveredSwipeButton !== null && hoveredSwipeButton?.type === 'persona') {
        onChoose(
          hoveredSwipeButton.personaId
            ? (personas.find((p) => p.id === hoveredSwipeButton?.personaId) ?? null)
            : null
        );
      }
    }
  };
</script>

{#snippet listItem(persona: PersonaView | null)}
  <li>
    <button
      type="button"
      class="persona-option"
      onclick={() => {
        onChoose(persona);
      }}
    >
      {#if persona}
        {@const light = persona.color_on_light ?? persona.color_on_dark}
        {@const dark = persona.color_on_dark ?? persona.color_on_light}
        <Avatar id={persona.id} src={persona.avatar_url} name={persona.display_name} size="small" />
        <span
          class={['persona-option-name sender-identity-name', { tinted: light !== null }]}
          style:--name-color-on-light={nameColorOnLight(light) ?? undefined}
          style:--name-color-on-dark={nameColorOnDark(dark) ?? undefined}
          >{persona.display_name}</span
        >
        {#if selected?.persona_id === persona.id}<CheckIcon />{/if}
      {:else}
        {#if account}
          <Avatar id={account.id} src={account.avatarUrl} name={account.name} size="small" />
        {:else}
          <Avatar size="small"><ProhibitIcon /></Avatar>
        {/if}
        <span class="persona-option-name">{accountLabel}</span>
        {#if !selected}<CheckIcon />{/if}
      {/if}
    </button>
  </li>
{/snippet}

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
          hovered: persona
            ? hoveredSwipeButton?.personaId === persona.id
            : hoveredSwipeButton?.personaId === null,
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
  {#if alternateAvatarMode && !!selected}
    {@const current = personas.find((persona) => persona.id === selected.persona_id)}
    {#if current}
      <ul class="persona-options grid" {@attach scrollHint}>
        {@render alternateAvatarItem({ kind: 'main', view: current })}
        {#each current.alternate_avatars as avatar (avatar.id)}
          {@render alternateAvatarItem({ kind: 'alternate', view: avatar, persona: current })}
        {/each}
      </ul>
    {/if}
  {:else}
    <ul class={['persona-options', { grid }]} {@attach scrollHint}>
      {@render (grid ? gridItem : listItem)(null)}
      {#each filteredPersonas as persona, index (`${index}:${persona.id}`)}
        {@render (grid ? gridItem : listItem)(persona)}
      {/each}
    </ul>
  {/if}
</div>

<style>
  .persona-menu {
    display: flex;
    flex-direction: column;
    gap: var(--space-200);
    margin-bottom: var(--space-800);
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
    flex-grow: 1;
    height: fit-content;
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
</style>
