<script module lang="ts">
  import type { PreviewEmote } from '#src/generated/protocol';

  export interface RoomPreview {
    sender: string | null;
    text: string;
    emotes: readonly PreviewEmote[];
  }
</script>

<script lang="ts">
  import type { RoomListItemView, StatusView } from '#src/generated/protocol';
  import PreviewSegments from '#lib/features/room/messages/PreviewSegments.svelte';
  import { previewSegments } from '#lib/features/room/messages/reply-preview.js';
  import { mediaPreviewSettings } from '#lib/settings/media-previews.svelte.js';
  import { preferences } from '#lib/settings/preferences.svelte.js';
  import CalendarRowEvent from '#lib/features/calendar/CalendarRowEvent.svelte';
  import StatusEmoji from '#lib/ui/primitives/StatusEmoji.svelte';
  import Tooltip from '#lib/ui/primitives/Tooltip.svelte';
  import { i18n } from '#lib/i18n.js';

  interface Props {
    name: string;
    room?: RoomListItemView;
    preview?: RoomPreview | null;
    peerStatus?: StatusView | null;
  }

  let { name, room, preview = null, peerStatus = null }: Props = $props();

  const SENDER_MARKER = '\uFFFC';
  let emotesShown = $derived(mediaPreviewSettings.shownIn(room));
</script>

<span class="room-text">
  <span class="room-name"><bdi>{name}</bdi></span>
  {#if preview}
    <span class="room-topic">
      {#if preview.sender}
        {const [before, after] = $derived(
          i18n.t('nav.previewSender', { name: SENDER_MARKER }).split(SENDER_MARKER)
        )}
        <strong class="room-preview-sender">{before}<bdi>{preview.sender}</bdi>{after}</strong>
      {/if}<bdi>
        <PreviewSegments
          segments={previewSegments(preview.text, emotesShown ? preview.emotes : [])}
        />
      </bdi>
    </span>
  {:else if room?.is_direct && room.topic_preview && preferences.showDmTopics}
    <Tooltip label={room.topic_preview}>
      {#snippet trigger({ props })}
        <span {...props} class="room-topic"><bdi>{room.topic_preview}</bdi></span>
      {/snippet}
    </Tooltip>
  {:else if peerStatus}
    {const peerStatusLabel = $derived(
      [peerStatus.emoji, peerStatus.text].filter(Boolean).join(' ')
    )}
    <Tooltip label={peerStatusLabel}>
      {#snippet trigger({ props })}
        <span {...props} class="room-topic">
          <StatusEmoji emoji={peerStatus.emoji} />{peerStatus.text}
        </span>
      {/snippet}
    </Tooltip>
  {:else if room?.room_kind === 'calendar' && preferences.showSpaceEvents}
    <CalendarRowEvent roomId={room.room_id} />
  {/if}
</span>

<style>
  .room-name,
  .room-topic {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .room-text {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
  }

  .room-preview-sender {
    font-weight: var(--font-weight-600);
    margin-inline-end: var(--space-050);
  }

  .room-topic {
    font-size: var(--font-size-small);
    font-weight: var(--font-weight-400);
    line-height: var(--line-height-small);
    margin-top: calc(-1 * var(--space-050));
    opacity: var(--opacity-p300);
  }
</style>
