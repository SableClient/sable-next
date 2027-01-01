<script lang="ts">
  import type { Snippet } from 'svelte';

  import { i18n } from '#lib/i18n.js';

  import RoomSidePanel from './RoomSidePanel.svelte';

  interface Props {
    modal?: boolean;
    onClose: () => void;
    children: Snippet;
  }

  let { modal = false, onClose, children }: Props = $props();
</script>

<RoomSidePanel
  title={i18n.t('common.searchMessages')}
  closeLabel={i18n.t('search.close')}
  resizeLabel={i18n.t('search.resize')}
  widthKey="sable-room-search-width"
  {modal}
  {onClose}
>
  {@render children()}
</RoomSidePanel>
