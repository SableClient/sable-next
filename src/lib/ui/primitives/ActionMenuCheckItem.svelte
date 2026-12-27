<script lang="ts">
  import ActionMenuItem from './ActionMenuItem.svelte';

  interface Props {
    checked: boolean;
    kind?: 'radio' | 'checkbox';
    label: string;
    closeOnSelect?: boolean;
    disabled?: boolean;
    onSelect: () => void;
  }

  let { checked, kind, label, closeOnSelect = true, disabled = false, onSelect }: Props = $props();
</script>

<ActionMenuItem {checked} {kind} {closeOnSelect} {disabled} {onSelect}>
  <span class="menu-check" aria-hidden="true">{checked ? '✓' : ''}</span>
  <span>{label}</span>
</ActionMenuItem>
