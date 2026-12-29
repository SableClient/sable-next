<script lang="ts">
  import { i18n } from '#lib/i18n.js';

  import type { ActionItem } from './action-menu.js';
  import ActionMenuItem from './ActionMenuItem.svelte';

  let { action }: { action: ActionItem } = $props();

  let Icon = $derived(action.icon);
</script>

{#if action.visible ?? true}
  <ActionMenuItem disabled={action.disabled} destructive={action.destructive} onSelect={action.run}>
    <Icon />
    {i18n.t(action.label)}
  </ActionMenuItem>
{/if}
