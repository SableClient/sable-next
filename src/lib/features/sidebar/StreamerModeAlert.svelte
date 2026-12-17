<script lang="ts" module>
  export function priorityProvider() {
    return {
      get priority(): Priority {
        return streamerMode.active ? { level: 'warning', icon: BroadcastIcon } : null;
      },
    };
  }
</script>

<script lang="ts">
  import BroadcastIcon from 'phosphor-svelte/lib/BroadcastIcon';

  import { openSettingsOver } from '#lib/features/settings/settings-navigation.js';
  import { streamerMode } from '#lib/privacy/streamer-mode.svelte.js';
  import { i18n } from '#lib/i18n.js';
  import AlertBanner from '#lib/ui/primitives/AlertBanner.svelte';
  import Button from '#lib/ui/primitives/Button.svelte';
  import type { Priority } from '#lib/features/sidebar/alerts.js';
</script>

<AlertBanner icon={BroadcastIcon}>
  {#snippet title()}
    {i18n.t('settings.streamerBannerTitle')}
  {/snippet}
  {#snippet body()}
    {streamerMode.automatic
      ? i18n.t('settings.streamerBannerAutomatic')
      : i18n.t('settings.streamerBannerManual')}
  {/snippet}
  {#snippet actions()}
    {#if !streamerMode.automatic}
      <Button variant="ghost" size="small" onclick={() => streamerMode.toggle()}>
        {i18n.t('settings.streamerBannerTurnOff')}
      </Button>
    {/if}
    <Button variant="primary" size="small" onclick={(event) => openSettingsOver(event, 'privacy')}>
      {i18n.t('nav.settings')}
    </Button>
  {/snippet}
</AlertBanner>
