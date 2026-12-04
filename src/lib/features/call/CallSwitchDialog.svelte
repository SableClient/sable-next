<script lang="ts">
  import { i18n } from '#lib/i18n.js';
  import ConfirmDialog from '#lib/ui/primitives/ConfirmDialog.svelte';

  interface Props {
    roomName: string;
    onConfirm: (always: boolean) => void;
    onCancel: () => void;
  }

  let { roomName, onConfirm, onCancel }: Props = $props();

  let always = $state(false);
</script>

<ConfirmDialog
  open
  title={i18n.t('call.switchTitle')}
  description={i18n.t('call.switchDescription', { room: roomName })}
  confirmLabel={i18n.t('call.switchConfirm')}
  confirmVariant="primary"
  cancelLabel={i18n.t('call.switchStay')}
  onConfirm={() => onConfirm(always)}
  onOpenChange={(open) => {
    if (!open) onCancel();
  }}
>
  <label class="call-switch-always">
    <input type="checkbox" bind:checked={always} />
    {i18n.t('call.switchAlways')}
  </label>
</ConfirmDialog>

<style>
  .call-switch-always {
    align-items: center;
    display: flex;
    font-size: var(--font-size-small);
    gap: var(--space-200);
  }
</style>
