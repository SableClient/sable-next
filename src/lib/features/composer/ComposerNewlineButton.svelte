<script lang="ts">
  import { mergeProps } from 'bits-ui';
  import KeyReturnIcon from 'phosphor-svelte/lib/KeyReturnIcon';
  import { i18n } from '#lib/i18n.js';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';
  import Tooltip from '#lib/ui/primitives/Tooltip.svelte';

  interface Props {
    onNewline: () => void;
  }

  let { onNewline }: Props = $props();
</script>

<Tooltip label={i18n.t('composer.insertNewline')}>
  {#snippet trigger({ props })}
    <IconButton
      {...mergeProps(props, {
        onclick: onNewline,
        onmousedown: (event: MouseEvent) => {
          event.preventDefault();
        },
      })}
      variant="ghost"
      size="small"
      class="composer-newline"
      label={i18n.t('composer.insertNewline')}
    >
      <KeyReturnIcon />
    </IconButton>
  {/snippet}
</Tooltip>
