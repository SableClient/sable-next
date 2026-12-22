<script lang="ts">
  import { untrack } from 'svelte';

  import { i18n } from '#lib/i18n.js';
  import type { StagedFile } from '#lib/composer/composer-files.js';
  import ConfirmDialog from '#lib/ui/primitives/ConfirmDialog.svelte';
  import FormField from '#lib/ui/primitives/FormField.svelte';
  import TextArea from '#lib/ui/primitives/TextArea.svelte';

  interface Props {
    item: StagedFile;
    onApply: (alt: string) => void;
    onClose: () => void;
  }

  let { item, onApply, onClose }: Props = $props();
  let draft = $state(untrack(() => item.alt ?? ''));

  function apply(): void {
    onApply(draft.trim());
    onClose();
  }
</script>

<ConfirmDialog
  open
  title={i18n.t('composer.describeTitle', { name: item.file.name })}
  description={i18n.t('composer.describeExplain')}
  confirmLabel={i18n.t('common.save')}
  confirmVariant="primary"
  onConfirm={apply}
  onOpenChange={(open) => {
    if (!open) onClose();
  }}
>
  <FormField fieldId="staged-alt" label={i18n.t('composer.imageDescription')}>
    <TextArea id="staged-alt" bind:value={draft} rows={4} />
  </FormField>
</ConfirmDialog>
