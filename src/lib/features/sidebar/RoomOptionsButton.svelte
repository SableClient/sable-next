<script lang="ts">
  import DotsThreeVerticalIcon from 'phosphor-svelte/lib/DotsThreeVerticalIcon';

  import { i18n } from '#lib/i18n.js';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';

  interface Props {
    open: boolean;
    label?: string;
    onToggle: (trigger: HTMLElement) => void;
  }

  let { open, label = i18n.t('room.menuLabel'), onToggle }: Props = $props();
</script>

<IconButton
  variant="ghost"
  size="small"
  class="room-options-trigger room-menu-trigger selection-open"
  tabindex={-1}
  aria-hidden="true"
  {label}
  aria-haspopup="menu"
  aria-expanded={open}
  data-state={open ? 'open' : 'closed'}
  onclick={(event) => {
    onToggle(event.currentTarget);
  }}
>
  <DotsThreeVerticalIcon />
</IconButton>
