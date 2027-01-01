<script lang="ts">
  import type { Snippet } from 'svelte';

  import { i18n } from '#lib/i18n.js';
  import ActionMenu from '#lib/ui/primitives/ActionMenu.svelte';
  import ActionMenuCheckItem from '#lib/ui/primitives/ActionMenuCheckItem.svelte';

  import type { StagedFile } from '#lib/composer/composer-files.js';

  interface Props {
    item: StagedFile;
    /** What automatic resolves to, unknown until the file has been read. */
    auto: boolean | undefined;
    onSetGif: (id: number, gif: boolean | undefined) => void;
    trigger: Snippet<[{ props: Record<string, unknown> }]>;
  }

  let { item, auto, onSetGif, trigger }: Props = $props();

  let choices = $derived([
    {
      value: undefined,
      label:
        auto === undefined
          ? 'composer.playAsAuto'
          : auto
            ? 'composer.playAsAutoGif'
            : 'composer.playAsAutoVideo',
    },
    { value: true, label: 'composer.playAsGif' },
    { value: false, label: 'composer.playAsVideo' },
  ]);
</script>

<ActionMenu label={i18n.t('composer.playbackOptions', { name: item.file.name })} {trigger}>
  {#each choices as choice (choice.value)}
    <ActionMenuCheckItem
      checked={item.gif === choice.value}
      label={i18n.t(choice.label)}
      onSelect={() => {
        onSetGif(item.id, choice.value);
      }}
    />
  {/each}
</ActionMenu>
