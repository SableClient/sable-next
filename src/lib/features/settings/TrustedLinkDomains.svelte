<script lang="ts">
  import PlusIcon from 'phosphor-svelte/lib/PlusIcon';
  import TrashIcon from 'phosphor-svelte/lib/TrashIcon';

  import { i18n } from '#lib/i18n.js';
  import {
    normalizeTrustedDomain,
    parseTrustedDomains,
    serializeTrustedDomains,
    trustDomain,
  } from '#lib/platform/trusted-domains.js';
  import { preferences, setPreference } from '#lib/settings/preferences.svelte.js';
  import Button from '#lib/ui/primitives/Button.svelte';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';
  import SettingsAnchorLink from '#lib/ui/primitives/SettingsAnchorLink.svelte';
  import TextInput from '#lib/ui/primitives/TextInput.svelte';
  import '#lib/ui/primitives/settings-row.css';

  let domains = $derived(parseTrustedDomains(preferences.trustedLinkDomains));
  let draft = $state('');
  let candidate = $derived(normalizeTrustedDomain(draft));
  let canAdd = $derived(candidate !== null && !domains.includes(candidate));

  function add(): void {
    if (!canAdd) return;
    setPreference('trustedLinkDomains', trustDomain(preferences.trustedLinkDomains, draft));
    draft = '';
  }

  function remove(domain: string): void {
    setPreference(
      'trustedLinkDomains',
      serializeTrustedDomains(domains.filter((entry) => entry !== domain))
    );
  }
</script>

<section class="settings-form" aria-labelledby="trusted-link-domains">
  <div class="settings-heading-row">
    <h3 id="trusted-link-domains" data-settings-outline>
      {i18n.t('settings.trustedLinkDomains')}
    </h3>
    <SettingsAnchorLink anchor="trusted-link-domains" />
  </div>
  <p class="hint settings-description">{i18n.t('settings.trustedLinkDomainsHint')}</p>

  {#if domains.length === 0}
    <p class="settings-empty">{i18n.t('settings.trustedLinkDomainsEmpty')}</p>
  {:else}
    <ul class="settings-item-list">
      {#each domains as domain (domain)}
        <li>
          <span class="settings-item-text">{domain}</span>
          <IconButton
            variant="subtle"
            size="large"
            label={i18n.t('settings.trustedLinkDomainsRemove', { domain })}
            onclick={() => remove(domain)}
          >
            <TrashIcon />
          </IconButton>
        </li>
      {/each}
    </ul>
  {/if}

  <form
    class="add-row"
    onsubmit={(event) => {
      event.preventDefault();
      add();
    }}
  >
    <TextInput
      bind:value={draft}
      aria-label={i18n.t('settings.trustedLinkDomainsLabel')}
      placeholder={i18n.t('settings.trustedLinkDomainsPlaceholder')}
      autocomplete="off"
      spellcheck="false"
    />
    <Button type="submit" size="small" disabled={!canAdd}>
      <PlusIcon />
      {i18n.t('common.add')}
    </Button>
  </form>
</section>

<style>
  .add-row {
    display: flex;
    gap: var(--space-300);
  }

  .add-row :global(.text-input) {
    flex: 1;
    min-width: 0;
  }

  .add-row :global(.btn) {
    flex: none;
    white-space: nowrap;
  }
</style>
