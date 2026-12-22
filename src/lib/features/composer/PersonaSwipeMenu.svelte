<script lang="ts" module>
  export const ACCOUNT_ITEM = '';
</script>

<script lang="ts">
  import type { PersonaSelectionView, PersonaView } from '#src/generated/protocol';

  import ProhibitIcon from 'phosphor-svelte/lib/ProhibitIcon';

  import { i18n } from '#lib/i18n.js';
  import '#lib/features/room/members/sender-identity.css';
  import Avatar from '#lib/ui/primitives/Avatar.svelte';
  import Tooltip from '#lib/ui/primitives/Tooltip.svelte';
  import SwipeMenuSheet from '#lib/ui/SwipeMenuSheet.svelte';
  import type { SwipeMenu } from '#lib/ui/swipe-menu.svelte.js';

  interface Props {
    menu: SwipeMenu;
    personas: readonly PersonaView[];
    selected: PersonaSelectionView | null;
    account?: { id: string; name: string; avatarUrl: string | null } | null;
  }

  let { menu, personas, selected, account = null }: Props = $props();
  let accountLabel = $derived(
    account
      ? i18n.t('personas.pickerAccount', { name: account.name })
      : i18n.t('personas.pickerOffGlobal')
  );
  let filteredPersonas = $derived(
    personas.filter((persona) => persona.id !== selected?.persona_id)
  );
</script>

{#snippet gridItem(persona: PersonaView | null, hovered: string | null)}
  {const label = $derived(persona ? persona.display_name : accountLabel)}
  {const id = $derived(persona ? persona.id : ACCOUNT_ITEM)}

  <li>
    <button
      type="button"
      data-swipe-item={id}
      class={[
        'persona-grid-option',
        { selected: persona ? selected?.persona_id === persona.id : !selected },
        { hovered: hovered === id },
      ]}
      onclick={() => {
        menu.choose(id);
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

<SwipeMenuSheet {menu} label={i18n.t('personas.pickerLabel')} closeLabel={i18n.t('common.cancel')}>
  {#snippet children(hovered)}
    {@render gridItem(null, hovered)}
    {#each filteredPersonas as persona, index (`${index}:${persona.id}`)}
      {@render gridItem(persona, hovered)}
    {/each}
  {/snippet}
</SwipeMenuSheet>

<style>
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
</style>
