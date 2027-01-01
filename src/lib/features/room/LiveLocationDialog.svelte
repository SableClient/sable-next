<script lang="ts">
  import type { LiveLocationView, MemberView } from '#src/generated/protocol';
  import { i18n } from '#lib/i18n.js';
  import { redact } from '#lib/privacy/redact.js';
  import { formatTime } from '#lib/ui/date-time.js';
  import Alert from '#lib/ui/primitives/Alert.svelte';
  import ResponsiveInfoDialog from '#lib/ui/primitives/ResponsiveInfoDialog.svelte';
  import Spinner from '#lib/ui/primitives/Spinner.svelte';

  import MemberIdentityRow from './members/MemberIdentityRow.svelte';
  import { findMember } from '#lib/rooms/member-identity.js';

  interface Props {
    open?: boolean;
    shares: readonly LiveLocationView[];
    members: readonly MemberView[];
  }

  let { open = $bindable(false), shares, members }: Props = $props();

  const shareKey = (share: LiveLocationView): string => `${share.user_id}|${share.device_id}`;

  let chosen = $state<string | null>(null);
  let shown = $derived(shares.find((share) => shareKey(share) === chosen) ?? shares[0]);
</script>

<ResponsiveInfoDialog
  bind:open
  label={i18n.t('timeline.liveLocation')}
  closeLabel={i18n.t('common.close')}
>
  {#snippet header()}
    <h2>{i18n.t('timeline.liveLocation')}</h2>
  {/snippet}
  {#snippet body(desktop)}
    <div class={['live-locations', { desktop }]}>
      <div class="map" data-sheet-no-drag>
        <svelte:boundary>
          {const { default: LocationMap } = await import('#lib/ui/LocationMap.svelte')}
          <LocationMap
            latitude={shown.latitude}
            longitude={shown.longitude}
            accuracy={shown.accuracy}
            label={findMember(members, shown.user_id)?.display_name ?? redact(shown.user_id)}
          />
          {#snippet pending()}<Spinner />{/snippet}
          {#snippet failed()}
            <Alert variant="critical" role="alert">{i18n.t('common.mapLoadFailed')}</Alert>
          {/snippet}
        </svelte:boundary>
      </div>
      <ul>
        {#each shares as share (shareKey(share))}
          <li>
            <button
              type="button"
              class="choice"
              aria-pressed={share === shown}
              onclick={() => (chosen = shareKey(share))}
            >
              <MemberIdentityRow userId={share.user_id} {members}>
                {#snippet secondary()}
                  <span class="updated">
                    {i18n.t('timeline.liveLocationUpdated', { time: formatTime(share.updated_at) })}
                  </span>
                {/snippet}
              </MemberIdentityRow>
            </button>
          </li>
        {/each}
      </ul>
    </div>
  {/snippet}
</ResponsiveInfoDialog>

<style>
  .live-locations {
    display: grid;
    gap: var(--space-300);
    padding-block: var(--space-300);
  }

  .live-locations.desktop {
    width: min(32rem, calc(100vw - 2rem));
  }

  .map {
    display: grid;
    min-height: 10rem;
    place-items: center;
  }

  .map > :global(.location-frame) {
    width: 100%;
  }

  ul {
    display: grid;
    gap: var(--space-100);
    list-style: none;
    margin: 0;
    max-height: 14rem;
    overflow: hidden auto;
    padding: 0;
  }

  button {
    background: none;
    border: var(--border-width) solid transparent;
    border-radius: var(--radius);
    color: var(--surface-on-container);
    cursor: pointer;
    font: inherit;
    padding: var(--space-200);
    width: 100%;
  }

  button:hover {
    background: var(--surface-container-hover);
  }

  .updated {
    font-size: var(--font-size-small);
  }
</style>
