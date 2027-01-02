<script lang="ts">
  import type { MemberView, RoomListItemView } from '#src/generated/protocol';

  import { useCoreClient } from '#lib/core/context.js';
  import { serverSupport } from '#lib/core/server-support.svelte.js';
  import { roomMentionAudience } from '#lib/features/composer/room-mention.js';
  import ScheduledMessages from '#lib/features/composer/ScheduledMessages.svelte';
  import { i18n } from '#lib/i18n.js';
  import { toasts } from '#lib/ui/toasts.svelte.js';

  import ConversationComposer from './conversation/ConversationComposer.svelte';
  import type { Conversation } from './conversation/conversation.svelte.js';
  import { useLiveLocationSharing } from './live-location.svelte.js';
  import type { RoomRules } from './room-rules.svelte.js';
  import type { RoomSession } from './room-session.svelte.js';
  import type { TombstoneJoin } from './room-tombstone-join.svelte.js';
  import RoomPresencePrompt from './RoomPresencePrompt.svelte';
  import RoomRulesBanner from './RoomRulesBanner.svelte';
  import RoomTombstoneBanner from './RoomTombstoneBanner.svelte';
  import type { ReplyDirection } from '#lib/features/composer/step-shortcuts.js';

  interface Props {
    conversation: Conversation;
    roomId: string;
    roomName: string;
    room: RoomListItemView | undefined;
    members: readonly MemberView[];
    roomSession: RoomSession;
    tombstoneJoin: TombstoneJoin;
    rules: RoomRules;
    tombstoned: boolean;
    mounted: boolean;
    canPost: boolean;
    canReact: boolean;
    composer?: ConversationComposer;
    onReplyStep: (direction: ReplyDirection) => void;
    onJumpToContext: (eventId: string) => void;
  }

  let {
    conversation,
    roomId,
    roomName,
    room,
    members,
    roomSession,
    tombstoneJoin,
    rules,
    tombstoned,
    mounted,
    canPost,
    canReact,
    composer = $bindable(),
    onReplyStep,
    onJumpToContext,
  }: Props = $props();

  const core = useCoreClient();
  const liveLocation = useLiveLocationSharing();
  let schedulingSupported = $state(false);

  $effect(() => {
    void core.accountRevision;
    let alive = true;
    schedulingSupported = false;
    core.rpc.session
      .delayedEventsSupported()
      .then((supported) => {
        if (alive) schedulingSupported = supported;
      })
      .catch((error: unknown) => {
        console.debug('[sable composer] scheduling support unknown', error);
      });
    return () => {
      alive = false;
    };
  });

  async function shareLive(durationMs: number): Promise<void> {
    try {
      const result = await liveLocation.start(roomId, durationMs);
      if (result === 'denied') toasts.error(i18n.t('room.liveLocationDenied'));
      else if (result === 'unavailable') toasts.error(i18n.t('room.liveLocationUnavailable'));
    } catch (error) {
      console.warn('[sable location] live location not started', error);
      toasts.error(i18n.t('room.liveLocationStartFailed'));
    }
  }
</script>

{#if tombstoned}
  <RoomTombstoneBanner
    isSpace={room?.room_kind === 'space'}
    body={roomSession.tombstoneBody}
    resolved={roomSession.tombstoneChecked}
    successorId={roomSession.tombstoneReplacementId}
    joined={tombstoneJoin.successorJoined}
    joining={tombstoneJoin.joining}
    failed={tombstoneJoin.failed}
    onOpen={() => tombstoneJoin.open()}
    onJoin={() => void tombstoneJoin.join()}
  />
{:else if rules.blocking}
  <RoomRulesBanner onView={() => (rules.open = true)} />
{:else}
  <RoomPresencePrompt {roomId} roomName={room?.display_name ?? ''} />
  {#if mounted}
    <ScheduledMessages
      {roomId}
      revision={conversation.scheduledRevision}
      editing={conversation.context?.kind === 'schedule' ? conversation.context.eventId : null}
      onEdit={conversation.editScheduled}
    />
    <ConversationComposer
      bind:this={composer}
      {conversation}
      {roomId}
      roomMembers={members}
      roomMentionAudience={roomMentionAudience(
        roomSession.powerLevels,
        roomSession.permissions?.own_power_level ?? 0,
        members
      )}
      onSchedule={
        schedulingSupported && room?.encrypted === false ? conversation.schedule : undefined
      }
      onShareLive={
        serverSupport(core)?.sticky_events
          ? (durationMs: number) => void shareLive(durationMs)
          : undefined
      }
      {canReact}
      {roomName}
      readOnly={!canPost}
      encrypted={room?.encrypted ?? null}
      onDeleteEdited={conversation.redact}
      onEditLast={conversation.editLast}
      onEditNext={conversation.editNext}
      {onReplyStep}
      {onJumpToContext}
    />
  {/if}
{/if}
