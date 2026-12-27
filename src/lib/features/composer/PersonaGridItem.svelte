<script lang="ts" module>
  import { i18n } from '#lib/i18n.js';

  export function accountPersonaLabel(account: { name: string } | null): string {
    return account
      ? i18n.t('personas.pickerAccount', { name: account.name })
      : i18n.t('personas.pickerOffGlobal');
  }
</script>

<script lang="ts">
  import type { PersonaSelectionView, PersonaView } from '#src/generated/protocol';

  import ProhibitIcon from 'phosphor-svelte/lib/ProhibitIcon';

  import Avatar from '#lib/ui/primitives/Avatar.svelte';
  import Tooltip from '#lib/ui/primitives/Tooltip.svelte';

  import './persona-grid.css';

  interface Props {
    persona: PersonaView | null;
    account: { id: string; name: string; avatarUrl: string | null } | null;
    selected: PersonaSelectionView | null;
    swipeId?: string;
    hovered?: boolean;
    onclick: () => void;
  }

  let { persona, account, selected, swipeId, hovered = false, onclick }: Props = $props();
  let label = $derived(persona ? persona.display_name : accountPersonaLabel(account));
</script>

<li>
  <button
    type="button"
    data-swipe-item={swipeId}
    class={[
      'persona-grid-option',
      { selected: persona ? selected?.persona_id === persona.id : !selected },
      { hovered },
    ]}
    {onclick}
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
