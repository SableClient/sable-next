<script lang="ts">
  import ChatCircleIcon from 'phosphor-svelte/lib/ChatCircleIcon';
  import PushPinIcon from 'phosphor-svelte/lib/PushPinIcon';
  import ThreadIcon from 'phosphor-svelte/lib/ScribbleLoopIcon';

  import { page } from '$app/state';
  import { useCoreClient } from '#lib/core/context.js';
  import type { CallVoiceState } from '#lib/features/call/call-session.svelte.js';
  import { voiceChat, voiceJoin } from '#lib/features/room/voice-chat.svelte.js';
  import { i18n } from '#lib/i18n.js';
  import { redact } from '#lib/privacy/redact.js';
  import { usePresenceStore } from '#lib/rooms/presence.svelte.js';
  import { unreadDot } from '#lib/rooms/quiet-rooms.svelte.js';
  import { showsRoomAvatar } from '#lib/rooms/room-appearance.svelte.js';
  import { useRoomList } from '#lib/rooms/room-list.svelte.js';
  import { hasUnread, NO_UNREAD } from '#lib/rooms/unread.js';
  import { resolveUserStatus } from '#lib/rooms/user-status.js';
  import { preferences } from '#lib/settings/preferences.svelte.js';
  import Avatar from '#lib/ui/primitives/Avatar.svelte';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';
  import PresenceDot from '#lib/ui/primitives/PresenceDot.svelte';
  import RoomIcon from '#lib/ui/primitives/RoomIcon.svelte';
  import Tooltip from '#lib/ui/primitives/Tooltip.svelte';
  import { whenVisible } from '#lib/ui/when-visible.js';

  import BridgeBadge from './BridgeBadge.svelte';
  import CallParticipantList from './CallParticipantList.svelte';
  import GroupAvatar from './GroupAvatar.svelte';
  import type { NavOverlays } from './nav-overlays.svelte.js';
  import type { RoomNavRow } from './nav-rows.js';
  import { dmPeerId, messagePreview } from './room-preview.js';
  import RoomRow from './RoomRow.svelte';
  import RoomRowStatus from './RoomRowStatus.svelte';
  import RoomRowText from './RoomRowText.svelte';
  import RoomVoiceLive from './RoomVoiceLive.svelte';
  import { useThreadSidebar } from '#lib/rooms/thread-sidebar.svelte.js';
  import { unreadLabel } from './unread-label.js';

  const WARM_DWELL_MS = 300;

  interface Props {
    item: RoomNavRow;
    href: string;
    active: boolean;
    sectionClosed: boolean;
    position?: number;
    setSize?: number;
    collapsed: boolean;
    named: boolean;
    iconMode: Parameters<typeof showsRoomAvatar>[0];
    hasParent: boolean;
    showBridgeBadges: boolean;
    callRoomId: string | null;
    callParticipants: readonly string[];
    callVoiceStates: ReadonlyMap<string, CallVoiceState>;
    overlays: NavOverlays;
    onNavigate?: (href: string) => void;
    onOpen: (href: string) => void;
  }

  let {
    item,
    href,
    active,
    sectionClosed,
    position,
    setSize,
    collapsed,
    named,
    iconMode,
    hasParent,
    showBridgeBadges,
    callRoomId,
    callParticipants,
    callVoiceStates,
    overlays,
    onNavigate,
    onOpen,
  }: Props = $props();

  const core = useCoreClient();
  const roomList = useRoomList();
  const presenceStore = usePresenceStore();
  const threadSidebar = useThreadSidebar();

  let linkedThread = $derived(page.url.searchParams.get('thread'));
  let room = $derived(item.room);
  let name = $derived(room ? room.display_name : item.roomId);
  let avatarUrl = $derived(room ? room.display_avatar_url : null);
  let counts = $derived(room ? roomList.badgeUnreadFor(room) : NO_UNREAD);
  let mentions = $derived(counts.highlight);
  let unread = $derived(counts.unread);
  let marked = $derived(counts.marked ?? false);
  let countLabel = $derived(unreadLabel(counts));
  let participants = $derived(
    item.roomId === callRoomId && callParticipants.length > 0
      ? callParticipants
      : (room?.call_participants ?? [])
  );
  let live = $derived(participants.length);
  let voicePlacement = $derived(
    room?.room_kind === 'voice' ? preferences.voiceParticipantPlacement : null
  );
  let roomLabel = $derived(
    collapsed && voicePlacement === 'inline' && live > 0
      ? `${name}, ${i18n.t('nav.voiceLive', { count: live })}`
      : name
  );
  let notifyMode = $derived(room ? roomList.notificationOverride(room.room_id) : null);
  let typing = $derived(
    !preferences.hideTypingIndicators &&
      room !== undefined &&
      roomList.typingUsers.has(room.room_id) &&
      mentions === 0 &&
      unread === 0 &&
      !marked
  );
  let peerId = $derived(room?.is_direct ? dmPeerId(room, core.session?.user_id) : null);
  let peerPresence = $derived(peerId ? presenceStore.peek(peerId) : null);
  let peerStatus = $derived(peerId ? resolveUserStatus(core.profile(peerId), peerPresence) : null);
  let preview = $derived(room ? messagePreview(room) : null);
  let closed = $derived(sectionClosed && !(room !== undefined && (active || hasUnread(counts))));
  let sidebarThreads = $derived(
    !collapsed && !closed ? (threadSidebar?.rows(item.roomId) ?? []) : []
  );
  let selectedThread = $derived(
    active && sidebarThreads.some((thread) => thread.id === linkedThread)
  );
  let revision = $derived(room?.latest_event?.event_id ?? '');
  let parentLines = $derived(
    (item.threads ?? [])
      .filter((line) => line.kind !== 'last')
      .map((line) => ({ ...line, kind: 'through' as const }))
  );

  function threadDiscovery(roomId: string, revision: string, includeActive: boolean) {
    return whenVisible(
      () => threadSidebar?.discover(roomId, revision, includeActive),
      '0px',
      WARM_DWELL_MS
    );
  }

  function openCallVolume(event: MouseEvent, userId: string, name: string): void {
    if (!(event.currentTarget instanceof HTMLElement)) return;
    event.preventDefault();
    overlays.show({ kind: 'volume', userId, name, anchor: event.currentTarget });
  }

  function openParticipant(event: MouseEvent, userId: string): void {
    if (!(event.currentTarget instanceof HTMLElement)) return;
    overlays.show({
      kind: 'participant',
      userId,
      roomId: item.roomId,
      anchor: event.currentTarget,
    });
    core.shownProfile(userId).catch((error: unknown) => {
      console.debug('[sable nav] peer profile unavailable', error);
    });
  }
</script>

{#snippet glyph()}
  <RoomIcon
    roomKind={room?.room_kind ?? null}
    {hasParent}
    joinRule={room?.join_rule ?? null}
    weight={active ? 'fill' : 'regular'}
  />
{/snippet}

{#snippet voiceChatButton()}
  <IconButton
    variant="ghost"
    size="small"
    class="room-options-trigger"
    tabindex={-1}
    aria-hidden="true"
    label={i18n.t(active && voiceChat.open ? 'call.hideChat' : 'call.showChat')}
    aria-pressed={active && voiceChat.open}
    onclick={() => {
      voiceChat.open = !(active && voiceChat.open);
      if (!active) onOpen(href);
    }}
  >
    <ChatCircleIcon weight={active && voiceChat.open ? 'fill' : 'regular'} />
  </IconButton>
{/snippet}

<RoomRow
  rowKey={item.key}
  {href}
  threads={item.threads}
  depth={item.depth}
  {collapsed}
  {closed}
  unread={mentions > 0 || unread > 0 || marked}
  tooltip={
    collapsed
      ? roomLabel
      : room?.canonical_alias && !room.is_direct
        ? redact(room.canonical_alias)
        : undefined
  }
  {overlays}
  menu={room ? { kind: 'room', room, parentSpaceId: item.parentSpaceId ?? null } : null}
  actions={room?.room_kind === 'voice' ? voiceChatButton : undefined}
  aria-level={collapsed ? 1 : 2}
  aria-setsize={position === undefined ? undefined : setSize}
  aria-posinset={position}
  draggable="false"
  data-sable="room-list-item"
  onclick={() => onNavigate?.(href)}
  ondblclick={
    room?.room_kind === 'voice'
      ? () => {
          voiceJoin.roomId = room.room_id;
        }
      : undefined
  }
  aria-label={collapsed ? (countLabel ? `${roomLabel}, ${countLabel}` : roomLabel) : undefined}
  aria-current={active && !selectedThread ? 'page' : undefined}
  {@attach 
    threadSidebar && room?.state === 'joined' && !collapsed && !closed
      ? threadDiscovery(item.roomId, revision, preferences.showActiveThreadsInSidebar)
      : undefined
  }
  {@attach whenVisible(
    () => {
      roomList.warm(item.roomId);
    },
    '0px',
    WARM_DWELL_MS
  )}
>
  {#if (room?.is_direct ?? false) || showsRoomAvatar(iconMode, collapsed, Boolean(avatarUrl))}
    <span class="room-avatar">
      {#if avatarUrl}
        <Avatar
          class={['room-avatar-icon', { voice: room?.room_kind === 'voice' }]}
          id={item.roomId}
          src={avatarUrl}
          size="small"
          uniform
          recolor={!room?.is_direct}
        >
          {@render glyph()}
        </Avatar>
      {:else if room && room.group_members.length > 0}
        <GroupAvatar members={room.group_members.slice(0, 2)} />
      {:else if room && (room.is_direct || named)}
        <Avatar class="room-avatar-icon" id={item.roomId} {name} size="small" />
      {:else}
        <div
          class={[
            'avatar-root avatar-small room-avatar-icon glyph',
            { voice: room?.room_kind === 'voice' },
          ]}
          aria-hidden="true"
        >
          <span class="avatar-fallback">{@render glyph()}</span>
        </div>
      {/if}
      {#if room?.bridge && showBridgeBadges}
        {const bridge = $derived(room.bridge)}
        <Tooltip label={i18n.t('nav.bridgedFrom', { network: bridge.network })}>
          {#snippet trigger({ props })}
            <BridgeBadge {...props} {bridge} />
          {/snippet}
        </Tooltip>
      {/if}
      {#if peerPresence && peerPresence.presence !== 'offline'}
        <PresenceDot
          presence={peerPresence.presence}
          label={i18n.t(`presence.${peerPresence.presence}`)}
          class="room-presence"
          size="medium"
        />
      {/if}
    </span>
  {:else}
    <span class="room-icon" aria-hidden="true">
      {@render glyph()}
    </span>
  {/if}
  {#if !collapsed}
    <RoomRowText {name} {room} {preview} {peerStatus} />
  {/if}
  {#if room && live > 0 && (!collapsed || voicePlacement === 'inline')}
    <RoomVoiceLive {participants} showFaces={voicePlacement !== 'below'} showCount={!collapsed} />
  {/if}
  <RoomRowStatus
    {counts}
    dm={room?.is_direct ?? false}
    {typing}
    {collapsed}
    {notifyMode}
    dotHidden={room !== undefined && unreadDot(room.room_id) === 'hide'}
  />
</RoomRow>
{#each sidebarThreads as thread, index (thread.id)}
  {const title = $derived(thread.title || i18n.t('timeline.thread'))}
  {const threadHref = $derived(
    href +
      '?thread=' +
      encodeURIComponent(thread.id) +
      (room?.room_kind === 'calendar' ? '&timeline=events' : '')
  )}
  {const isSelected = $derived(active && linkedThread === thread.id)}
  <RoomRow
    small
    href={threadHref}
    threads={[
      ...parentLines,
      {
        level: item.depth,
        kind: index === sidebarThreads.length - 1 ? 'last' : 'branch',
      },
    ]}
    depth={item.depth + 1}
    collapsed={false}
    unread={thread.unread}
    {overlays}
    menu={{ kind: 'thread', roomId: item.roomId, thread }}
    aria-level={3}
    aria-selected={isSelected}
    aria-current={isSelected ? 'page' : undefined}
    aria-label={thread.unread ? i18n.t('nav.unreadThread', { name: title }) : title}
    onclick={() => onNavigate?.(threadHref)}
  >
    <ThreadIcon size={16} aria-hidden="true" />
    <span class="thread-name">{title}</span>
    {#if thread.pinned || thread.unread}
      <span class="thread-row-status" aria-hidden="true">
        {#if thread.pinned}<PushPinIcon size={14} weight="fill" />{/if}
        {#if thread.unread}<span class="thread-unread-dot"></span>{/if}
      </span>
    {/if}
  </RoomRow>
{/each}
{#if room && (voicePlacement === 'both' || voicePlacement === 'below') && live > 0}
  <CallParticipantList
    {participants}
    screenSharers={room.screen_sharers}
    {collapsed}
    {closed}
    voiceStates={room.room_id === callRoomId ? callVoiceStates : undefined}
    onVolume={openCallVolume}
    onParticipant={openParticipant}
  />
{/if}

<style>
  .thread-name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .thread-row-status {
    align-items: center;
    display: inline-flex;
    flex: none;
    gap: var(--space-100);
  }

  .thread-unread-dot {
    background: var(--primary-main);
    border-radius: var(--radii-round);
    flex: none;
    height: var(--space-200);
    width: var(--space-200);
  }
</style>
