<script lang="ts">
  import { goto } from '$app/navigation';
  import { electronBridge, type ScreenShareCandidate } from '#lib/platform/electron.js';
  import { roomSectionPath } from '#lib/rooms/permalink.js';
  import type { RoomList } from '#lib/rooms/room-list.svelte.js';
  import { preferences } from '#lib/settings/preferences.svelte.js';
  import LazyModule from '#lib/ui/LazyModule.svelte';

  import type { CallAnswering } from './call-answering.svelte.js';
  import type { CallSession } from './call-session.svelte.js';
  import type { IncomingCall } from './incoming-calls.svelte.js';
  import IncomingCallDialog from './IncomingCallDialog.svelte';
  import { effectiveVolume, screenVolumeKey } from './participant-volumes.svelte.js';

  interface Props {
    callSession: CallSession;
    roomList: RoomList;
    calls: CallAnswering;
  }

  let { callSession, roomList, calls }: Props = $props();

  let incoming = $derived(calls.incoming.calls.at(0) ?? null);
  let incomingRoom = $derived(incoming ? roomList.byId(incoming.roomId) : undefined);

  let screenSharePick = $state.raw<{
    sources: ScreenShareCandidate[];
    settle: (id: string | null) => void;
  } | null>(null);
  $effect(() => {
    const stop = electronBridge()?.onScreenSharePick(
      (sources) =>
        new Promise((resolve) => {
          screenSharePick = {
            sources,
            settle: (id) => {
              screenSharePick = null;
              resolve(id);
            },
          };
        })
    );
    return () => {
      stop?.();
      screenSharePick?.settle(null);
    };
  });

  let callUserIds = $derived(
    new Map(callSession.members.map((member) => [member.identity, member.user_id]))
  );
  const callVolumeOf = (identity: string, screen: boolean): number => {
    const userId = callUserIds.get(identity) ?? identity;
    if (!screen) return effectiveVolume(userId);
    const watched = callSession.transport.participants.some(
      (participant) =>
        participant.identity === identity &&
        participant.screenShare !== undefined &&
        callSession.watchedScreenShareIds.includes(participant.screenShare.id)
    );
    return watched ? effectiveVolume(screenVolumeKey(userId)) : 0;
  };
</script>

{#if
  preferences.callScreenPreview &&
  callSession.active &&
  callSession.views === 0 &&
  callSession.rooms.length > 0
}
  <LazyModule load={() => import('./ScreenSharePreview.svelte')}>
    {#snippet children({ default: ScreenSharePreview })}
      <ScreenSharePreview
        session={callSession}
        onReturn={() => {
          if (callSession.roomId !== null) {
            // eslint-disable-next-line svelte/no-navigation-without-resolve -- roomSectionPath() resolves the route itself
            void goto(roomSectionPath(roomList.rooms, callSession.roomId));
          }
        }}
      />
    {/snippet}
  </LazyModule>
{/if}
{#if callSession.rooms.length > 0}
  <LazyModule load={() => import('./CallAudio.svelte')}>
    {#snippet children({ default: CallAudio })}
      {#each callSession.rooms as entry (entry.backendId)}
        <CallAudio
          room={entry.room}
          telemetry={callSession.telemetry}
          deafened={callSession.deafened}
          volumeOf={callVolumeOf}
        />
      {/each}
    {/snippet}
  </LazyModule>
{:else if callSession.mediaReady}
  <LazyModule load={() => import('./NativeCallAudio.svelte')}>
    {#snippet children({ default: NativeCallAudio })}
      <NativeCallAudio
        participants={callSession.transport.participants}
        deafened={callSession.deafened}
        volumeOf={callVolumeOf}
        setVolume={(identity, volume, screen) =>
          callSession.setParticipantVolume(identity, volume, screen)
        }
      />
    {/snippet}
  </LazyModule>
{/if}
{#if screenSharePick}
  {const pick = $derived(screenSharePick)}
  <LazyModule load={() => import('./ScreenSharePickerDialog.svelte')}>
    {#snippet children({ default: ScreenSharePickerDialog })}
      <ScreenSharePickerDialog
        sources={pick.sources}
        onShare={(id) => {
          pick.settle(id);
        }}
        onCancel={() => {
          pick.settle(null);
        }}
      />
    {/snippet}
  </LazyModule>
{/if}
{#if callSession.pendingSwitch && callSession.roomId !== null}
  {const roomId = $derived(callSession.roomId)}
  <LazyModule load={() => import('./CallSwitchDialog.svelte')}>
    {#snippet children({ default: CallSwitchDialog })}
      <CallSwitchDialog
        roomName={roomList.byId(roomId)?.name ?? roomId}
        onConfirm={(always) => void callSession.confirmSwitch(always)}
        onCancel={() => {
          callSession.pendingSwitch = null;
        }}
      />
    {/snippet}
  </LazyModule>
{/if}
{#if callSession.choosingScreenAudio}
  <LazyModule load={() => import('./ScreenShareAudioDialog.svelte')}>
    {#snippet children({ default: ScreenShareAudioDialog })}
      <ScreenShareAudioDialog
        device={callSession.sharesDeviceAudio}
        onShare={(choice) => void callSession.shareScreenWith(choice)}
        onCancel={() => {
          callSession.choosingScreenAudio = false;
        }}
      />
    {/snippet}
  </LazyModule>
{/if}
<IncomingCallDialog
  call={incoming}
  roomName={incomingRoom?.name ?? incoming?.roomName ?? incoming?.roomId ?? ''}
  onAccept={(call: IncomingCall) => void calls.accept(call)}
  onDecline={(call: IncomingCall) => void calls.incoming.decline(call)}
/>
