<script lang="ts">
  import type { MemberView } from '#src/generated/protocol';
  import { useCoreClient } from '#lib/core/context.js';
  import { i18n } from '#lib/i18n.js';
  import { redact } from '#lib/privacy/redact.js';
  import { formatTime } from '#lib/ui/date-time.js';
  import Alert from '#lib/ui/primitives/Alert.svelte';
  import Button from '#lib/ui/primitives/Button.svelte';
  import { toasts } from '#lib/ui/toasts.svelte.js';

  import { RoomLiveLocations, useLiveLocationSharing } from './live-location.svelte.js';
  import LiveLocationDialog from './LiveLocationDialog.svelte';
  import { findMember } from '#lib/rooms/member-identity.js';

  interface Props {
    roomId: string;
    members: readonly MemberView[];
  }

  let { roomId, members }: Props = $props();

  const live = new RoomLiveLocations(useCoreClient(), () => roomId);
  const sharing = useLiveLocationSharing();

  let open = $state(false);
  let stopping = $state(false);
  let own = $derived(live.shares.find((share) => share.this_device));
  let people = $derived([...new Set(live.shares.map((share) => share.user_id))]);
  let summary = $derived.by(() => {
    if (sharing.starting.has(roomId)) return i18n.t('room.liveLocationStarting');
    if (people.length > 1) return i18n.t('room.liveLocationPeople', { count: people.length });
    if (own) return i18n.t('room.liveLocationOwn', { time: formatTime(own.ends_at) });
    if (people.length === 1)
      return i18n.t('room.liveLocationPerson', {
        name: findMember(members, people[0])?.display_name ?? redact(people[0]),
      });
    return null;
  });

  $effect(() => {
    if (live.shares.length === 0) open = false;
  });

  async function stop(): Promise<void> {
    stopping = true;
    try {
      await sharing.stop(roomId);
    } catch (error) {
      console.warn('[sable location] live location not stopped', error);
      toasts.error(i18n.t('room.liveLocationStopFailed'));
    } finally {
      stopping = false;
    }
  }
</script>

{#if summary !== null}
  <Alert role="region" aria-label={i18n.t('timeline.liveLocation')} class="live-location">
    <p role="status">{summary}</p>
    <div class="live-location-actions">
      {#if live.shares.length > 0}
        <Button onclick={() => (open = true)}>{i18n.t('room.liveLocationView')}</Button>
      {/if}
      {#if own}
        <Button variant="danger" loading={stopping} onclick={() => void stop()}>
          {i18n.t('room.liveLocationStop')}
        </Button>
      {/if}
    </div>
  </Alert>
{/if}

{#if live.shares.length > 0}
  <LiveLocationDialog bind:open shares={live.shares} {members} />
{/if}

<style>
  :global(.live-location) {
    align-items: center;
    display: grid;
    gap: var(--space-300);
    margin: var(--space-300);
  }

  .live-location-actions {
    display: flex;
    gap: var(--space-200);
    justify-content: flex-end;
  }

  @media (--app-layout) {
    :global(.live-location) {
      grid-template-columns: 1fr auto;
    }
  }
</style>
