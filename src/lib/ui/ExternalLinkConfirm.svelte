<script lang="ts">
  import { i18n } from '#lib/i18n.js';
  import { externalLinkRequest } from '#lib/platform/external-link-request.svelte.js';
  import { openAppLink, openWebLink } from '#lib/platform/external-links.js';
  import { isWebProtocol } from '#lib/platform/link-schemes.js';
  import { trustDomain } from '#lib/platform/trusted-domains.js';
  import { preferences, setPreference } from '#lib/settings/preferences.svelte.js';
  import Alert from '#lib/ui/primitives/Alert.svelte';
  import ConfirmDialog from '#lib/ui/primitives/ConfirmDialog.svelte';

  let url = $derived(externalLinkRequest.current);
  let claimedHost = $derived(externalLinkRequest.claimedHost);
  let parsed = $derived(url === null ? null : URL.parse(url));
  let isWeb = $derived(parsed !== null && isWebProtocol(parsed.protocol));
  let trust = $state(false);

  function open(): void {
    const href = url;
    const host = parsed?.hostname;
    const remember = trust && isWeb && claimedHost === null && host;
    externalLinkRequest.current = null;
    trust = false;
    if (href === null) return;
    if (remember)
      setPreference('trustedLinkDomains', trustDomain(preferences.trustedLinkDomains, host));
    void (isWeb ? openWebLink(href) : openAppLink(href)).catch((error: unknown) => {
      console.warn('[sable links] app link unavailable', href, error);
    });
  }
</script>

{#if url !== null}
  <ConfirmDialog
    open
    title={i18n.t(isWeb ? 'externalLink.webTitle' : 'externalLink.title')}
    description={i18n.t(isWeb ? 'externalLink.webDescription' : 'externalLink.description')}
    confirmLabel={i18n.t('externalLink.confirm')}
    confirmVariant="primary"
    onConfirm={open}
    onOpenChange={(open) => {
      if (open) return;
      externalLinkRequest.current = null;
      trust = false;
    }}
  >
    {#if claimedHost !== null && parsed !== null}
      <Alert variant="warning" role="alert">
        {i18n.t('externalLink.mismatch', { claimed: claimedHost, actual: parsed.hostname })}
      </Alert>
    {/if}
    <p class="external-link-url">{url}</p>
    {#if isWeb && claimedHost === null && parsed !== null}
      <label class="trust">
        <input type="checkbox" bind:checked={trust} />
        {i18n.t('externalLink.trust', { domain: parsed.hostname })}
      </label>
    {/if}
  </ConfirmDialog>
{/if}

<style>
  .external-link-url {
    font-family: var(--font-family-mono);
    margin: 0;
    max-height: 8rem;
    overflow-wrap: anywhere;
    overflow-y: auto;
    user-select: text;
  }

  .trust {
    align-items: center;
    display: flex;
    font-size: var(--font-size-small);
    gap: var(--space-200);
  }
</style>
