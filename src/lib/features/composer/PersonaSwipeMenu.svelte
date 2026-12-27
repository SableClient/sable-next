<script lang="ts" module>
  export const ACCOUNT_ITEM = '';
</script>

<script lang="ts">
  import type { PersonaSelectionView, PersonaView } from '#src/generated/protocol';

  import { i18n } from '#lib/i18n.js';
  import '#lib/features/room/members/sender-identity.css';
  import SwipeMenuSheet from '#lib/ui/SwipeMenuSheet.svelte';
  import type { SwipeMenu } from '#lib/ui/swipe-menu.svelte.js';

  import PersonaGridItem from './PersonaGridItem.svelte';

  interface Props {
    menu: SwipeMenu;
    personas: readonly PersonaView[];
    selected: PersonaSelectionView | null;
    account?: { id: string; name: string; avatarUrl: string | null } | null;
  }

  let { menu, personas, selected, account = null }: Props = $props();
  let filteredPersonas = $derived(
    personas.filter((persona) => persona.id !== selected?.persona_id)
  );
</script>

{#snippet gridItem(persona: PersonaView | null, hovered: string | null)}
  {const id = $derived(persona ? persona.id : ACCOUNT_ITEM)}

  <PersonaGridItem
    {persona}
    {account}
    {selected}
    swipeId={id}
    hovered={hovered === id}
    onclick={() => {
      menu.choose(id);
    }}
  />
{/snippet}

<SwipeMenuSheet {menu} label={i18n.t('personas.pickerLabel')} closeLabel={i18n.t('common.cancel')}>
  {#snippet children(hovered)}
    {@render gridItem(null, hovered)}
    {#each filteredPersonas as persona, index (`${index}:${persona.id}`)}
      {@render gridItem(persona, hovered)}
    {/each}
  {/snippet}
</SwipeMenuSheet>
