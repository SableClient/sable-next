<script lang="ts">
  import type { HTMLTextareaAttributes } from 'svelte/elements';
  import './form-control.css';

  type Props = Omit<HTMLTextareaAttributes, 'class' | 'value'> & {
    value?: string;
    error?: boolean;
    class?: string;
  };

  let { value = $bindable(''), error = false, class: className = '', ...rest }: Props = $props();
</script>

<textarea
  bind:value
  data-sable="text-area"
  {...rest}
  class={['form-control', 'text-area', { 'form-control-error': error }, className]}
></textarea>

<style>
  .text-area {
    --form-control-padding-block: var(--space-200);

    min-height: 6rem;
    resize: vertical;
    width: 100%;
  }
</style>
