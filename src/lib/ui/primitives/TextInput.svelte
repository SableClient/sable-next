<script lang="ts">
  import type { ClassValue, HTMLInputAttributes } from 'svelte/elements';
  import './form-control.css';
  import type { Snippet } from 'svelte';

  type Props = Omit<HTMLInputAttributes, 'value' | 'class'> & {
    value?: string;
    class?: ClassValue;
    after?: Snippet;
  };

  let { value = $bindable(''), class: className = '', after, ...rest }: Props = $props();
</script>

<div class="form-control input-field">
  <input bind:value {...rest} class={['text-input', className]} />
  {#if after}
    <div class="input-after">
      {@render after()}
    </div>
  {/if}
</div>

<style>
  .input-field {
    display: flex;
    width: 100%;
  }

  .input-field:autofill,
  .input-field:-webkit-autofill {
    -webkit-text-fill-color: var(--form-control-color);
  }

  .input-field:focus-within {
    border-color: var(--primary-main);
    box-shadow: 0 0 0 var(--focus-ring-width) var(--focus-ring);
  }

  .input-field:-webkit-autofill {
    box-shadow:
      inset 0 0 0 var(--form-control-ring) var(--form-control-line),
      inset 0 0 0 1000px var(--form-control-container);
  }

  .text-input {
    background: none;
    border: 0;
    color: inherit;
    flex: 1 1 4rem;
    font: inherit;
    font-size: max(var(--font-size-label), var(--font-size-input-min));
    min-width: 0;
    outline: none;
    padding: 0;
  }

  .input-after {
    align-content: center;
    display: flex;
    justify-items: center;
  }
</style>
