<script lang="ts">
  import Switch from './Switch.svelte';

  interface Props {
    label: string;
    hint: string;
    checked: boolean;
    disabled?: boolean;
    onCheckedChange: (checked: boolean) => void;
  }

  let { label, hint, checked, disabled = false, onCheckedChange }: Props = $props();
</script>

<div class="row">
  <div class="row-text">
    <span class="field-label">{label}</span>
    <p class="hint">{hint}</p>
  </div>
  <Switch {checked} {disabled} {label} {onCheckedChange} />
</div>

<style>
  .row {
    align-items: center;
    display: flex;
    gap: var(--space-400);
    justify-content: space-between;
  }

  .row-text {
    display: grid;
    gap: var(--space-100);
    min-width: 0;
  }

  .field-label {
    font-size: var(--font-size-small);
    font-weight: var(--font-weight-medium);
    line-height: var(--line-height-heading);
  }

  .hint {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
    line-height: var(--line-height-body);
    margin: 0;
  }
</style>
