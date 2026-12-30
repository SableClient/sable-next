<script lang="ts">
  import { useCoreClient } from '#lib/core/context.js';
  import { loadE2eePolicy } from '#lib/deployment/e2ee-policy.svelte.js';
  import { i18n } from '#lib/i18n.js';
  import { redact } from '#lib/privacy/redact.js';
  import ConfirmDialog from '#lib/ui/primitives/ConfirmDialog.svelte';
  import SwitchField from '#lib/ui/primitives/SwitchField.svelte';

  interface Props {
    open: boolean;
    userId: string;
    name: string;
    onOpenChange: (open: boolean) => void;
    onStart: (encrypted: boolean) => void;
  }

  let { open, userId, name, onOpenChange, onStart }: Props = $props();
  const policy = loadE2eePolicy(useCoreClient());
  let encrypted = $derived.by(() => {
    void open;
    return policy.current.defaultEncrypted;
  });
</script>

<ConfirmDialog
  {open}
  {onOpenChange}
  title={i18n.t('direct.confirmTitle', { name })}
  description={i18n.t('direct.confirmBody')}
  confirmLabel={i18n.t('direct.submit')}
  confirmVariant="primary"
  onConfirm={() => {
    onStart(encrypted);
    onOpenChange(false);
  }}
>
  <p class="user-id">{redact(userId)}</p>
  {#if !policy.current.forceDisabled}
    <SwitchField
      label={i18n.t('common.endToEndEncryption')}
      checked={encrypted}
      hint={i18n.t('direct.encryptionHint')}
      onCheckedChange={(next) => {
        encrypted = next;
      }}
    />
  {/if}
</ConfirmDialog>

<style>
  .user-id {
    font-size: var(--font-size-small);
    margin: 0;
    overflow-wrap: anywhere;
  }
</style>
