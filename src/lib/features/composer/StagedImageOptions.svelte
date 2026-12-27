<script lang="ts">
  import MapPinIcon from 'phosphor-svelte/lib/MapPinIcon';
  import type { Snippet } from 'svelte';

  import { i18n } from '#lib/i18n.js';
  import type { ImageMetadata } from '#lib/settings/definitions.js';
  import ActionMenu from '#lib/ui/primitives/ActionMenu.svelte';
  import ActionMenuCheckItem from '#lib/ui/primitives/ActionMenuCheckItem.svelte';
  import ActionMenuSub from '#lib/ui/primitives/ActionMenuSub.svelte';

  import type { StagedFile } from '#lib/composer/composer-files.js';

  interface Props {
    item: StagedFile;
    onSetMetadata: (id: number, metadata: ImageMetadata) => void;
    trigger: Snippet<[{ props: Record<string, unknown> }]>;
  }

  let { item, onSetMetadata, trigger }: Props = $props();

  const METADATA_CHOICES: readonly { value: ImageMetadata; label: string }[] = [
    { value: 'location', label: 'settings.imageMetadataLocation' },
    { value: 'all', label: 'settings.imageMetadataAll' },
    { value: 'keep', label: 'settings.imageMetadataKeep' },
  ];
</script>

<ActionMenu label={i18n.t('composer.imageOptions', { name: item.file.name })} {trigger}>
  <ActionMenuSub label={i18n.t('composer.metadataGroup')}>
    {#snippet trigger()}
      <MapPinIcon aria-hidden="true" />
      {i18n.t('composer.metadataGroup')}
    {/snippet}
    {#each METADATA_CHOICES as choice (choice.value)}
      <ActionMenuCheckItem
        checked={item.metadata === choice.value}
        label={i18n.t(choice.label)}
        onSelect={() => {
          onSetMetadata(item.id, choice.value);
        }}
      />
    {/each}
  </ActionMenuSub>
</ActionMenu>
