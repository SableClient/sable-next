<script lang="ts">
  import { helpUrl, privacyUrl, sourceUrl, termsLinks } from '#lib/deployment/links.js';
  import { loginConfiguration } from '#lib/deployment/deployment.js';
  import NetworkProxySettings from '#lib/features/settings/NetworkProxySettings.svelte';
  import { i18n } from '#lib/i18n.js';
  import { supportsNetworkProxy } from '#lib/platform/network-proxy.js';
  import ResponsiveInfoDialog from '#lib/ui/primitives/ResponsiveInfoDialog.svelte';
  import '#lib/ui/primitives/text-button.css';
  import { onMount } from 'svelte';

  const version = `v${import.meta.env.VITE_APP_VERSION ?? 'dev'}`;

  const links = $derived(
    [
      { text: i18n.t('common.sourceCode'), url: sourceUrl(loginConfiguration()) },
      { text: i18n.t('footer.help'), url: helpUrl(loginConfiguration()) },
      { text: i18n.t('footer.privacy'), url: privacyUrl(loginConfiguration()) },
      ...termsLinks(loginConfiguration()),
    ].filter((link): link is { text: string; url: string } => link.url !== null)
  );
  let proxySupported = $state(false);
  let proxyOpen = $state(false);

  onMount(() => {
    proxySupported = supportsNetworkProxy();
  });
</script>

<footer class="auth-footer">
  {#each links as link (link.url)}
    <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- external deployment URL -->
    <a href={link.url} rel="noopener noreferrer" target="_blank">{link.text}</a>
    <span aria-hidden="true">·</span>
  {/each}
  {#if proxySupported}
    <button type="button" class="text-button" onclick={() => (proxyOpen = true)}>
      {i18n.t('settings.networkProxy')}
    </button>
    <span aria-hidden="true">·</span>
  {/if}
  <span>
    {i18n.t('footer.poweredBy')}
    <a href="https://matrix.org" rel="noopener noreferrer" target="_blank">Matrix</a>
  </span>
  <span aria-hidden="true">·</span>
  <span>{version}</span>
</footer>

{#if proxySupported}
  <ResponsiveInfoDialog
    bind:open={proxyOpen}
    label={i18n.t('settings.networkProxy')}
    closeLabel={i18n.t('common.close')}
  >
    {#snippet header()}
      <h2>{i18n.t('settings.networkProxy')}</h2>
    {/snippet}
    {#snippet body()}
      <div class="proxy-body">
        <NetworkProxySettings />
      </div>
    {/snippet}
  </ResponsiveInfoDialog>
{/if}

<style>
  .auth-footer {
    align-items: center;
    color: var(--sec-main);
    display: flex;
    flex-wrap: wrap;
    font-size: var(--font-size-small);
    gap: var(--space-200);
    justify-content: center;
    margin: var(--space-400) auto 0;
  }

  .proxy-body :global(.settings-form) {
    padding-inline: 0;
  }

  .auth-footer a {
    color: inherit;
  }

  .auth-footer a:hover,
  .auth-footer .text-button:hover {
    color: var(--bg-on-container);
  }
</style>
