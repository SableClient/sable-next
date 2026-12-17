<script lang="ts">
  import { mergeProps } from 'bits-ui';
  import type { Snippet } from 'svelte';
  import type { ClassValue } from 'svelte/elements';

  import IconContext from 'phosphor-svelte/lib/IconContext';

  import Button from './Button.svelte';
  import Tooltip from './Tooltip.svelte';
  import type { ButtonProps, IconButtonSize } from './button-types';

  type Props = Omit<ButtonProps, 'children' | 'class' | 'size'> & {
    label: string;
    size?: IconButtonSize;
    class?: ClassValue;
    children?: Snippet;
  };

  let { label, size = 'medium', class: className = '', children, ...rest }: Props = $props();

  let wrapped = $derived('data-tooltip-trigger' in rest);

  function triggerProps(tooltipProps: Record<string, unknown>): Record<string, unknown> {
    const { 'data-state': state, ...merged } = mergeProps(tooltipProps, rest);
    return 'data-state' in rest ? { ...merged, 'data-state': state } : merged;
  }
</script>

{#snippet button(props: Record<string, unknown>)}
  <Button
    {...props}
    data-sable="icon-button"
    size="icon"
    aria-label={label}
    class={['icon-button', `icon-button-${size}`, className]}
  >
    <IconContext values={{ 'aria-hidden': 'true' }}>
      {@render children?.()}
    </IconContext>
  </Button>
{/snippet}

{#snippet trigger({ props }: { props: Record<string, unknown> })}
  {@render button(triggerProps(props))}
{/snippet}

{#if wrapped}
  {@render button(rest)}
{:else}
  <Tooltip {label} {trigger} />
{/if}
