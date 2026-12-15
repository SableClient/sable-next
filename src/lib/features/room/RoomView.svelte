<script lang="ts">
  import PageTitle from '#lib/ui/primitives/PageTitle.svelte';
  import { matrixLinkAction } from '#lib/rooms/matrix-link.js';
  import { MediaQuery } from 'svelte/reactivity';
  import { onDestroy, onMount, untrack } from 'svelte';
  import { on } from 'svelte/events';
  import type { RoomListItemView, PerMessageProfileView } from '#src/generated/protocol';
  import { goto } from '$app/navigation';
  import { setPageState } from '#lib/platform/page-state.js';
  import { page } from '$app/state';

  import { countNotificationsElsewhere } from '#lib/features/inbox/inbox.js';
  import { voiceChat, voiceJoin } from '#lib/features/room/voice-chat.svelte.js';

  import { useCoreClient } from '#lib/core/context.js';
  import { ancestorSpaceIds } from '#lib/rooms/spaces.js';
  import {
    abbreviationChanges,
    provideRoomAbbreviations,
    RoomAbbreviations,
  } from './room-abbreviations.svelte.js';
  import { memberName } from './members/members.js';
  import { provideRoomMemberNames } from './members/room-member-names.js';
  import { notifiedRelation } from './messages/notified-relation.js';
  import {
    latestPinChange,
    PinnedEvents,
    providePinnedEvents,
  } from './timeline/pinned-events.svelte.js';
  import { useBookmarks } from '#lib/rooms/bookmarks.svelte.js';
  import type ConversationComposer from './conversation/ConversationComposer.svelte';
  import RoomComposerArea from './RoomComposerArea.svelte';
  import InlineEdit from './conversation/InlineEdit.svelte';
  import { Conversation } from './conversation/conversation.svelte.js';
  import { donateSentMessage } from '#lib/features/share/donate-sent-message.js';
  import { personaSpaces } from '#lib/features/composer/persona-spaces.js';
  import { usePersonaStore } from '#lib/personas/personas.svelte.js';
  import { i18n } from '#lib/i18n.js';
  import { afterOverlayPops, holdOverlayBack } from '#lib/platform/overlay-back.svelte.js';
  import {
    matrixLinkPath,
    copyRoomLink,
    jumpRoomPath,
    roomSectionPath,
  } from '#lib/rooms/permalink.js';
  import { backToRoomList, searchInRoom, trackRoomEntry } from './room-navigation.js';
  import { isPublicRoom } from '#lib/rooms/public-room.js';
  import { findRoomByPathId, useRoomList } from '#lib/rooms/room-list.svelte.js';
  import { useJoinRequests } from '#lib/rooms/join-requests.svelte.js';
  import { ThreadRoots } from '#lib/rooms/thread-roots.svelte.js';
  import { useThreadSidebar } from '#lib/features/sidebar/thread-sidebar.svelte.js';
  import { usePresenceStore } from '#lib/rooms/presence.svelte.js';
  import { RoomMemberLoader } from '#lib/rooms/room-members.svelte.js';
  import { provideRoomCosmetics, RoomCosmetics } from '#lib/rooms/room-cosmetics.svelte.js';
  import { activeRoomTimeline } from '#lib/rooms/timeline.svelte.js';
  import { AppLayout } from '#lib/ui/app-layout.svelte.js';
  import { BREAKPOINTS } from '#lib/ui/breakpoints.js';
  import { composerClearance } from '#lib/ui/composer-clearance.svelte.js';
  import { PanelWidth } from '#lib/ui/panel-width.svelte.js';
  import { providePanelStage } from '#lib/ui/motion.js';

  import { preferences } from '#lib/settings/preferences.svelte.js';
  import VoiceLobby from '#lib/features/call/VoiceLobby.svelte';
  import { useCallSession, type CallMedia } from '#lib/features/call/call-session.svelte.js';
  import {
    provideRoomMediaPreviews,
    RoomMediaPreviews,
  } from './media/room-media-previews.svelte.js';
  import ThreadView from './conversation/ThreadView.svelte';
  import MentionProfile from './members/MentionProfile.svelte';
  import RoomHeader from './RoomHeader.svelte';
  import RoomHeaderActions from './RoomHeaderActions.svelte';
  import { openSettingsOver } from '#lib/features/settings/settings-navigation.js';
  import RoomHeaderMenu from './RoomHeaderMenu.svelte';
  import { canSendState } from './settings/permission-groups';
  import { WATCHED_LISTS_EVENT } from '#lib/rooms/meowlnir-config.js';
  import { discoverMeowlnirRooms, noteRoomOpened } from '#lib/rooms/meowlnir-registry.svelte.js';
  import RoomPinMenu from './RoomPinMenu.svelte';
  import RoomPredecessorNotice from './RoomPredecessorNotice.svelte';
  import RoomRulesDialog from './RoomRulesDialog.svelte';
  import { RoomRules, provideRoomRulesOpener } from './room-rules.svelte.js';
  import RoomReadReceipts from './timeline/RoomReadReceipts.svelte';
  import ChatBackground from './timeline/ChatBackground.svelte';
  import TimelineList from './timeline/TimelineList.svelte';
  import type { TimelineCallbacks } from './timeline/timeline-row.svelte.js';
  import { tagForLevel } from './settings/power-level-tags.js';
  import { memberListChanges } from './settings/member-list.svelte.js';
  import { provideSenderRoles, type SenderRole } from './members/sender-roles.js';
  import { powerTag } from './members/power-tags';
  import { splitVia } from '#lib/rooms/join-address.js';
  import type { MatrixLink } from '#lib/rooms/matrix-link.js';
  import { RoomSession } from './room-session.svelte.js';
  import { roomPermissionsFor } from '#lib/rooms/room-permissions.svelte.js';
  import { RoomPins, provideRoomPins } from './room-pins.svelte.js';
  import { useEventItems } from './messages/event-items.svelte.js';
  import { RoomReadActions } from './room-read-actions.svelte.js';
  import { RoomUnreadMentions } from './room-unread-mentions.svelte.js';
  import { MemberProfile } from './members/member-profile.svelte.js';
  import { RoomPanels, useOpenRoomSearch } from './room-panels.svelte.js';
  import { TombstoneJoin } from './room-tombstone-join.svelte.js';
  import RoomCallStage from './RoomCallStage.svelte';
  import RoomVoiceChat from './RoomVoiceChat.svelte';
  import RoomSidePanels from './RoomSidePanels.svelte';
  import RoomDialogs from './RoomDialogs.svelte';
  import { offersCall, RoomCallSupport } from './room-call-support.svelte.js';
  import { refreshRoomMembers } from './room-member-refresh.svelte.js';
  import { mediaViewerState } from '#lib/ui/media/media-viewer-state.svelte.js';
  import RoomDetailsPanel from './RoomDetailsPanel.svelte';

  interface Props {
    roomId: string;
    eventId?: string | null;
    notifiedEventId?: string | null;
    room?: RoomListItemView;
  }

  let { roomId, eventId = null, notifiedEventId = null, room }: Props = $props();
  const core = useCoreClient();
  const panels = new RoomPanels();
  const openRoomSearch = useOpenRoomSearch();
  const memberProfile = new MemberProfile(core);
  onDestroy(() => memberProfile.close());
  trackRoomEntry();
  const personas = usePersonaStore();
  const roomList = useRoomList();
  const joinRequests = useJoinRequests(core, roomList);
  const presenceStore = usePresenceStore();
  const timelineOwner = Symbol('room-view');
  const activeTimeline = activeRoomTimeline(core);
  const timeline = activeTimeline.timeline;
  const memberLoader = new RoomMemberLoader();
  const call = useCallSession();
  let prescreenMedia = $derived<CallMedia>({
    microphone: !preferences.callMicrophoneMuted,
    camera: false,
  });
  let composer = $state<ConversationComposer>();
  let timelineList = $state<TimelineList>();
  let receiptsOpen = $state(false);
  let resolvedRoom = $derived(findRoomByPathId(roomList.rooms, roomId) ?? room);
  let resolvedRoomId = $derived(resolvedRoom?.room_id ?? roomId);
  let dmPeers = $derived(
    resolvedRoom?.is_direct && core.session
      ? resolvedRoom.direct_targets.filter((target) => target !== core.session?.user_id)
      : []
  );
  let dmPresence = $derived(dmPeers.length === 1 ? presenceStore.get(dmPeers[0]) : null);
  const conversation = new Conversation({
    core,
    personas,
    timeline,
    roomId: () => resolvedRoomId,
    spaceIds: (id) => personaSpaces(roomList, id, page.params.spaceId).order,
    encrypted: () => resolvedRoom?.encrypted ?? null,
    publicRoom: () => resolvedRoom?.join_rule === 'public',
    canRedactOwn: () => roomSession.permissions?.can_redact_own ?? true,
    beforeSend: () =>
      preferences.jumpToLatestOnSend
        ? (timelineList?.resumeLive() ?? resumeLive())
        : Promise.resolve(),
    afterSend: (id) => donateSentMessage(core, roomList.byId(id)),
  });
  let settingsOpen = $state(false);
  let topicOpen = $state(false);
  let inviteOpen = $state(false);
  let jumpOpen = $state(false);
  let leaveOpen = $state(false);
  let reportOpen = $state(false);
  let detailsOpen = $state(false);
  let timelineAtBottom = $derived.by(() => {
    void roomId;
    return eventId === null;
  });

  const callSupport = new RoomCallSupport(core, () => resolvedRoomId);

  let pinRevision = $derived(latestPinChange(timeline.items));

  const pinnedEvents = new PinnedEvents(core.rpc.timeline);
  const roomSession = new RoomSession(core.rpc, pinnedEvents, roomPermissionsFor(core));
  providePinnedEvents(pinnedEvents);
  providePanelStage(() => panels.swapped);
  onDestroy(() => roomSession.dispose());
  const tombstoneJoin = new TombstoneJoin(
    core.rpc,
    roomList,
    () => resolvedRoomId,
    () => isTombstoned,
    roomSession
  );

  $effect(() => {
    if (pinRevision === null) return;
    const target = resolvedRoomId;
    if (target) void pinnedEvents.load(target);
  });

  const roomPins = new RoomPins(core.rpc.timeline, useEventItems());
  provideRoomPins(roomPins);
  $effect(() => {
    void pinRevision;
    const target = resolvedRoomId;
    if (target) void roomPins.refresh(target);
  });

  const bookmarks = useBookmarks();
  const threadSidebar = useThreadSidebar();
  const threads = new ThreadRoots(core, { lazyPreviews: true });
  let linkedThread = $derived(page.url.searchParams.get('thread'));
  let openedLinkedThread: string | null = null;
  let handledLinkedThread: string | null = null;
  let roomJoined = $derived(resolvedRoom?.state === 'joined');

  $effect(() => {
    void core.accountRevision;
    if (!roomJoined) return;
    const target = resolvedRoomId;
    void untrack(() => threads.start(target));
    return () => threads.stop();
  });

  $effect(() => {
    const previewing = panels.threadsOpen;
    untrack(() => threads.setPreviewing(previewing));
  });

  $effect(() => {
    const target = resolvedRoomId;
    const roots = threads.items;
    if (threads.activeRoomId !== target) return;
    untrack(() => threadSidebar?.remember(target, roots));
  });

  $effect(() => {
    const target = resolvedRoomId;
    const activity = threads.activity;
    if (threads.activeRoomId !== target) return;
    untrack(() => threadSidebar?.publishUnread(target, activity));
  });

  let threadEventId = $state<string | null>(null);

  function openThread(rootEventId: string, targetEventId: string | null = null): void {
    threadEventId = targetEventId;
    threads.markRootRead(rootEventId);
    panels.openThread(rootEventId);
  }

  function publishComposerClearance(node: HTMLElement): () => void {
    const host = node.parentElement;
    const update = (): void => {
      composerClearance.px = Math.max(0, window.innerHeight - node.getBoundingClientRect().top);
      host?.style.setProperty('--composer-height', `${String(node.offsetHeight)}px`);
    };
    const observer = new ResizeObserver(update);
    observer.observe(node);
    const stopResize = on(window, 'resize', update);
    return () => {
      observer.disconnect();
      stopResize();
      composerClearance.px = 0;
      host?.style.removeProperty('--composer-height');
    };
  }

  holdOverlayBack(() => panels.threadRootId !== null, closeThread);

  $effect(() => {
    void resolvedRoomId;
    memberLoader.reset();
    untrack(() => conversation.followRoom());
    conversation.forgetRequestedDetails();
    receiptsOpen = false;
    panels.reset();
    threadEventId = null;
    openedLinkedThread = null;
    handledLinkedThread = null;
    closeProfile();
  });

  function clearLinkedThread(): void {
    if (linkedThread === null) return;
    const { href } = page.url;
    void afterOverlayPops().then(() => {
      if (href !== page.url.href) return;
      const url = new URL(href);
      url.searchParams.delete('thread');
      // eslint-disable-next-line svelte/no-navigation-without-resolve -- rewrites the query of the current URL
      return goto(url, {
        replace: true,
        reset: false,
        state: page.state,
        persistState: page.state.mobileDrawer !== undefined,
      });
    });
  }

  function closeThread(): void {
    panels.closeThread();
    threadEventId = null;
    openedLinkedThread = null;
    clearLinkedThread();
  }

  $effect(() => {
    const rootId = linkedThread;
    if (!drawerCovered && rootId?.startsWith('$')) {
      if (handledLinkedThread === rootId) return;
      handledLinkedThread = rootId;
      openedLinkedThread = rootId;
      untrack(() => openThread(rootId));
    } else if (rootId === null) {
      handledLinkedThread = null;
      if (openedLinkedThread === null) return;
      const previous = openedLinkedThread;
      openedLinkedThread = null;
      untrack(() => {
        if (panels.threadRootId === previous) closeThread();
      });
    }
  });

  $effect(() => {
    const current = panels.threadRootId;
    if (openedLinkedThread !== null && current !== openedLinkedThread) {
      openedLinkedThread = null;
      untrack(() => clearLinkedThread());
    }
  });

  let permalinkTarget = $state<{
    roomId: string;
    eventId: string;
    rootEventId: string | null;
  } | null>(null);

  $effect(() => {
    const targetEventId = eventId;
    const targetRoomId = resolvedRoomId;
    if (targetEventId === null || linkedThread !== null) return;
    let active = true;
    void core.rpc.timeline
      .eventSource({ room_id: targetRoomId, event_id: targetEventId, include_original: false })
      .then(({ source }) => {
        if (!active) return;
        const relation = notifiedRelation(source);
        const rootEventId = relation?.thread ? relation.eventId : null;
        permalinkTarget = { roomId: targetRoomId, eventId: targetEventId, rootEventId };
        if (rootEventId !== null) openThread(rootEventId, targetEventId);
        else closeThread();
      })
      .catch((error: unknown) => {
        if (!active) return;
        permalinkTarget = { roomId: targetRoomId, eventId: targetEventId, rootEventId: null };
        closeThread();
        console.debug('[sable room] linked event unavailable', error);
      });
    return () => {
      active = false;
    };
  });

  let notifiedTarget = $state<{ eventId: string; target: string } | null>(null);
  let landingEventId = $derived(
    notifiedTarget !== null && notifiedTarget.eventId === notifiedEventId
      ? notifiedTarget.target
      : notifiedEventId
  );
  $effect(() => {
    const eventId = notifiedEventId;
    const target = resolvedRoomId;
    if (eventId === null) return;
    let active = true;
    core.rpc.timeline
      .eventSource({ room_id: target, event_id: eventId, include_original: false })
      .then(({ source }) => {
        const relation = notifiedRelation(source);
        if (!active || relation === null) return;
        notifiedTarget = { eventId, target: relation.eventId };
        if (relation.thread) openThread(relation.eventId, eventId);
      })
      .catch((error: unknown) => {
        console.debug('[sable room] notified event unavailable', error);
      });
    return () => {
      active = false;
    };
  });
  onMount(() => {
    void bookmarks.load();
  });
  let showReceiptFooter = $derived(
    !preferences.hideReadReceipts && preferences.readReceiptPlacement === 'room'
  );
  let latestReceiptItem = $derived.by(() => {
    if (!showReceiptFooter) return null;
    for (let index = timeline.items.length - 1; index >= 0; index -= 1) {
      const item = timeline.items[index];
      if (!item.event_id) continue;
      return item;
    }
    return null;
  });
  let latestReadBy = $derived(
    latestReceiptItem?.read_by.filter((readerId) => readerId !== core.session?.user_id) ?? []
  );
  let receiptMembers = $derived(
    memberLoader.members.filter((member) => latestReadBy.includes(member.user_id))
  );

  onDestroy(() => {
    void activeTimeline.stop(timelineOwner);
  });

  const rules = new RoomRules(core.rpc);
  provideRoomRulesOpener(() => {
    if (rules.view) rules.open = true;
  });
  let callParticipants = $derived(resolvedRoom?.call_participants ?? []);
  let callable = $derived(
    !(call.active && call.roomId === resolvedRoomId) &&
      !rules.blocking &&
      callSupport.current !== null &&
      callSupport.current.can_join &&
      (callSupport.current.has_focus || callParticipants.length > 0)
  );
  let callOffered = $derived(
    callable &&
      offersCall({
        direct: resolvedRoom?.is_direct ?? false,
        participants: callParticipants.length,
        members: memberLoader.members.length,
        alwaysShow: preferences.alwaysShowCallButton,
      })
  );

  let composerMounted = $state(false);
  $effect(() => {
    if (composerMounted) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const frame = requestAnimationFrame(() => {
      timer = setTimeout(() => {
        composerMounted = true;
      });
    });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  });
  let resolvedPermalink = $derived(
    permalinkTarget?.roomId === resolvedRoomId && permalinkTarget.eventId === eventId
      ? permalinkTarget
      : null
  );
  let timelineEventId = $derived(resolvedPermalink?.rootEventId ?? eventId);
  const sidePanels = new MediaQuery(BREAKPOINTS.sidePanels);
  const callStageRatio = new PanelWidth(
    'sable-call-stage-ratio',
    sidePanels.current ? 0.65 : 0.4,
    0.2,
    0.8
  );
  callStageRatio.restore();
  let timelineHeight = $state(0);
  let isVoiceRoom = $derived(resolvedRoom?.room_kind === 'voice');
  const voiceChatWidth = new PanelWidth('sable-voice-chat-width', 400, 300, 1000);
  voiceChatWidth.restore();
  let callShown = $derived(call.roomId === resolvedRoomId && (call.active || call.failure));
  let roomName = $derived(resolvedRoom ? resolvedRoom.display_name : roomId);
  let roomAvatar = $derived(resolvedRoom?.avatar_url ?? null);
  let roomTopic = $derived(resolvedRoom?.topic ?? null);
  let isTombstoned = $derived(resolvedRoom?.is_tombstoned ?? false);

  const abbreviations = new RoomAbbreviations(core.rpc);
  provideRoomAbbreviations(abbreviations);

  let canPost = $derived(!rules.blocking && (roomSession.permissions?.can_post ?? true));
  let canReact = $derived(!rules.blocking && (roomSession.permissions?.can_react ?? true));
  let rulesSourceName = $derived.by(() => {
    const source = rules.shown?.source_room_id;
    if (!source || source === resolvedRoomId) return null;
    return roomList.byId(source)?.name ?? source;
  });
  let online = $derived(core.sync?.state === 'live');

  $effect(() => {
    const target = resolvedRoomId;
    if (!target) return;
    void rules.load(target);
    return core.subscribeEvents((event) => {
      if (event.type === 'room_rules_changed') void rules.load(target);
    });
  });

  $effect(() => {
    const target = resolvedRoomId;
    if (!target) return;
    return core.subscribeEvents((event) => {
      if (event.type !== 'power_levels_changed' || event.room_id !== target) return;
      roomSession.details.refreshPowerLevels().catch((error: unknown) => {
        console.debug('[sable room] power levels unavailable', error);
      });
      callSupport.refresh();
    });
  });

  $effect(() => {
    if (online) rules.retry();
  });

  $effect(() => {
    if (voiceJoin.roomId !== resolvedRoomId || callSupport.current === null) return;
    voiceJoin.roomId = null;
    if (callable) untrack(joinCall);
  });
  const mediaPreviews = new RoomMediaPreviews(() => resolvedRoom?.join_rule ?? null);
  provideRoomMediaPreviews(mediaPreviews);
  $effect(() => {
    void mediaPreviews.load(resolvedRoomId);
  });
  provideRoomMemberNames({ displayName: memberDisplayName });
  let senderRoles = $derived.by((): Record<string, SenderRole> => {
    const tags = roomSession.powerTags;
    if (!tags) return {};
    return Object.fromEntries(
      memberLoader.members.flatMap((member) => {
        const tag = tagForLevel(tags, member.power_level);
        const icon = tag?.icon ?? null;
        const color = powerTag(member.power_level, i18n.t, tags).color;
        return icon || color ? [[member.user_id, { icon, name: tag?.name ?? null, color }]] : [];
      })
    );
  });
  provideSenderRoles((userId) => senderRoles[userId] ?? null);

  const cosmetics = new RoomCosmetics(core);
  provideRoomCosmetics(cosmetics);
  let routeSpace = $derived(findRoomByPathId(roomList.rooms, page.params.spaceId));
  let cosmeticsSpaceId = $derived(
    routeSpace?.space_children.some((child) => child.room_id === resolvedRoomId)
      ? routeSpace.room_id
      : null
  );

  onMount(() => cosmetics.watch());

  $effect(() => {
    void cosmetics.load(resolvedRoomId, cosmeticsSpaceId);
  });

  let ancestorSpaceKey = $derived(ancestorSpaceIds(roomList.roomSpaces(resolvedRoomId)).join(','));

  $effect(() => {
    void abbreviationChanges.version;
    const key = ancestorSpaceKey;
    void abbreviations.load(resolvedRoomId, key === '' ? [] : key.split(','));
  });
  let mentionCount = $derived(
    roomList.rooms
      .filter((room) => room.state === 'joined' && room.room_kind !== 'space')
      .reduce((total, room) => total + roomList.notificationsFor(room).highlight, 0)
  );
  let backUnread = $derived(
    countNotificationsElsewhere(roomList.rooms, resolvedRoomId, roomList.badgeUnreadFor)
  );
  let pageTitle = $derived(mentionCount > 0 ? `(${mentionCount}) ${roomName}` : roomName);
  const appLayout = new AppLayout();
  let drawerCovered = $derived(appLayout.drawerCovers(page.state));
  let phone = $derived(!appLayout.current);
  let mobileThreads = $derived(
    phone &&
      resolvedRoom?.room_kind === 'text' &&
      !resolvedRoom.is_direct &&
      (ancestorSpaceKey.length > 0 || cosmeticsSpaceId !== null)
  );
  let pinsOpen = $state(false);
  let desktop = $derived(sidePanels.current);
  let threadInPanel = $derived(desktop && preferences.threadPresentation === 'panel');
  let voiceView = $derived(isVoiceRoom && (!voiceChat.open || desktop));
  let voiceChatBeside = $derived(isVoiceRoom && voiceChat.open && desktop);
  let typingUserIds = $derived(roomList.typingUserIds(resolvedRoomId));
  let typingUsers = $derived(
    preferences.hideTypingIndicators
      ? []
      : typingUserIds.map((userId) => ({ userId, name: memberName(memberLoader.members, userId) }))
  );

  $effect(() => {
    roomSession.sync(resolvedRoomId, isTombstoned, memberListChanges.version);
  });

  $effect(() => {
    const target = resolvedRoomId;
    const userId = core.session?.user_id;
    const levels = roomSession.powerLevels;
    if (!target || !userId || !levels || resolvedRoom?.is_direct) return;
    const admin = canSendState(
      levels,
      roomSession.permissions?.own_power_level ?? 0,
      WATCHED_LISTS_EVENT
    );
    void noteRoomOpened(core, target, userId, admin);
  });

  $effect(() => {
    const userId = core.session?.user_id;
    if (userId) void discoverMeowlnirRooms(core, userId, roomList.rooms);
  });

  let canManageWidgets = $derived(
    canSendState(
      roomSession.powerLevels,
      roomSession.permissions?.own_power_level ?? 0,
      'im.vector.modular.widgets'
    )
  );

  $effect(() => {
    if (desktop && panels.desktopMembersOpen) void loadMembers();
  });

  // The SDK loads a replied-to event lazily, so a reply preview stays blank
  // until it is asked for.
  $effect(() => {
    conversation.fetchMissingReplyDetails();
  });

  // Returning to live drops the anchor from the URL.
  /** The `?event=` the effect below has handed to the timeline. */
  let openedRoomId: string | null = null;
  let timelineRoomId = $derived(resolvedRoom?.room_id);
  let roomHasUnread = $derived(
    (resolvedRoom?.unread ?? 0) > 0 ||
      (resolvedRoom?.highlight ?? 0) > 0 ||
      (resolvedRoom?.marked_unread ?? false)
  );

  $effect(() => {
    const activeRoomId = timelineRoomId;
    if (!activeRoomId) return;
    const targetEventId = timelineEventId;
    // Read outside `untrack`: the toggle only takes effect by re-subscribing.
    const hiddenEvents = preferences.showHiddenEvents;
    const serving = untrack(() => timeline.serves(activeRoomId, hiddenEvents));
    // A jump inside the open room waits to learn whether its target sits in a thread.
    if (serving && eventId !== null && resolvedPermalink === null) return;
    // A loaded event is reached by scrolling, in whichever context holds it.
    const loaded =
      serving &&
      targetEventId !== null &&
      untrack(() => timeline.items.some((item) => item.event_id === targetEventId));
    const openAtUnread = untrack(() => {
      if (openedRoomId === activeRoomId) return false;
      openedRoomId = activeRoomId;
      return (
        eventId === null &&
        notifiedEventId === null &&
        roomHasUnread &&
        preferences.openRoomsAtUnread
      );
    });
    if (!loaded) {
      const origin =
        jumpOrigin !== null && jumpOrigin.target === eventId ? jumpOrigin.origin : null;
      jumpOrigin = null;
      savedPosition =
        serving && targetEventId !== null && untrack(() => timeline.error) === null
          ? (untrack(() => timelineList?.capturePosition(origin)) ?? null)
          : null;
      void untrack(() =>
        activeTimeline.start(
          timelineOwner,
          activeRoomId,
          targetEventId,
          hiddenEvents,
          openAtUnread,
          landingEventId
        )
      );
    }
    void untrack(() => loadMembers());
  });

  async function loadMembers(): Promise<void> {
    const activeRoomId = resolvedRoomId;
    await memberLoader.load(activeRoomId, (roomId) =>
      core.rpc.members.list({ room_id: roomId, memberships: [] })
    );
  }

  refreshRoomMembers(core, memberLoader, () => resolvedRoomId);

  function toggleMembers(): void {
    if (panels.toggleMembers(desktop)) void loadMembers();
  }

  $effect(() => {
    const activeRoomId = resolvedRoomId;
    return core.subscribeEvents((event) => {
      if (event.type === 'room_widgets_changed' && event.room_id === activeRoomId) {
        roomSession.details.refreshWidgets().catch((error: unknown) => {
          console.debug('[sable room] widgets unavailable', error);
        });
      }
    });
  });

  const unreadMentions = new RoomUnreadMentions(
    core,
    () => resolvedRoomId,
    () => resolvedRoom?.highlight
  );

  function toggleWidgets(): void {
    panels.toggleWidgets();
  }

  function closeProfile(): void {
    memberProfile.close();
  }

  function mentionUser(userId: string, name: string): void {
    composer?.insertMention(userId, name);
  }

  function openProfile(
    userId: string,
    anchor: HTMLElement,
    pmp?: PerMessageProfileView | null
  ): void {
    if (pmp) {
      memberProfile.showPmp(userId, anchor, pmp);
    } else {
      void loadMembers();
      void memberProfile.show(userId, anchor);
    }
  }

  function handleMatrixLink(link: MatrixLink, anchor: HTMLAnchorElement): void {
    if (matrixLinkAction(anchor.href, link) !== null) {
      const target = matrixLinkPath(anchor.href);
      if (target !== null) {
        // eslint-disable-next-line svelte/no-navigation-without-resolve -- matrixLinkPath resolves the permalink route
        void afterOverlayPops().then(() => goto(target));
      }
      return;
    }
    if (link.kind === 'user') {
      openProfile(link.user_id, anchor);
      return;
    }

    // The href carries `?via=` inside the fragment, which the parsed link drops.
    const { via } = splitVia(anchor.href);
    const fromHome = preferences.showHome && (page.route.id?.startsWith('/(app)/home') ?? false);
    const target = jumpRoomPath(
      roomList.rooms,
      link.room_id,
      fromHome,
      link.kind === 'event' ? link.event_id : null,
      via
    );
    if (link.kind === 'event' && target === `${page.url.pathname}${page.url.search}`) {
      jumpToEvent(link.event_id);
      return;
    }
    void afterOverlayPops().then(() =>
      // eslint-disable-next-line svelte/no-navigation-without-resolve -- jumpRoomPath() resolves the route itself
      goto(target, {
        replace: phone && new URL(target, page.url.href).pathname === page.url.pathname,
      })
    );
  }

  function handleProfileLink(link: MatrixLink, anchor: HTMLAnchorElement): void {
    if (
      link.kind === 'user' &&
      memberProfile.anchor &&
      matrixLinkAction(anchor.href, link) === null
    ) {
      openProfile(link.user_id, memberProfile.anchor);
      return;
    }
    handleMatrixLink(link, anchor);
  }

  function copyEventLink(eventId: string, format?: 'matrix' | 'external'): void {
    const room = {
      room_id: resolvedRoomId,
      canonical_alias: resolvedRoom?.canonical_alias ?? null,
    };
    void copyRoomLink(core, room, eventId, format);
  }

  function memberDisplayName(userId: string): string | null {
    return memberLoader.members.find((member) => member.user_id === userId)?.display_name ?? null;
  }
  /** RoomPage is mounted by the home, direct and space routes alike, so the
      current path has to survive the rewrite. */
  function roomUrl(eventId: string | null): string {
    const url = new URL(page.url.href);
    if (eventId === null) url.searchParams.delete('event');
    else url.searchParams.set('event', eventId);
    return `${url.pathname}${url.search}`;
  }

  function landed(): void {
    if (notifiedEventId === null) return;
    void setPageState({ ...page.state, notified: undefined }, true);
  }

  function returnedToLatest(): void {
    if (eventId === null || panels.threadRootId !== null) return;
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- rewrites the query of the current, already resolved URL
    void goto(roomUrl(null), { replace: true, reset: false });
  }

  let savedPosition = $state<string | null>(null);
  let jumpOrigin: { target: string; origin: string } | null = null;

  function returnToPosition(): void {
    const position = savedPosition;
    savedPosition = null;
    if (position === null) return;
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- rewrites the query of the current, already resolved URL
    void goto(roomUrl(position), { replace: true, reset: false });
  }

  function jumpToLive(): void {
    void activeTimeline.start(timelineOwner, resolvedRoomId, null, preferences.showHiddenEvents);
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- rewrites the query of the current, already resolved URL
    void goto(roomUrl(null), { replace: true });
  }

  function jumpToEvent(eventId: string, origin: string | null = null): void {
    jumpOrigin = origin !== null ? { target: eventId, origin } : null;
    if (eventId === page.url.searchParams.get('event')) {
      if (!timelineList?.jumpToEvent(eventId)) {
        void activeTimeline.start(
          timelineOwner,
          resolvedRoomId,
          eventId,
          preferences.showHiddenEvents
        );
      }
      return;
    }
    const target = roomUrl(eventId);
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- rewrites the query of the current, already resolved URL
    void afterOverlayPops().then(() => goto(target, { replace: phone, reset: false }));
  }

  function requestHistory(count = 25): Promise<boolean> {
    return timeline.paginateBackward(count);
  }

  function requestFuture(): Promise<boolean> {
    return timeline.paginateForward(25);
  }

  const readActions = new RoomReadActions(
    core,
    () => resolvedRoomId,
    timeline,
    () => timelineList
  );

  function requestUnread(eventId: string): Promise<void> {
    return activeTimeline.startUnread(
      timelineOwner,
      resolvedRoomId,
      eventId,
      preferences.showHiddenEvents
    );
  }

  function resumeLive(): Promise<void> {
    return activeTimeline.resumeLive(timelineOwner);
  }

  function toggleThreads(): void {
    panels.toggleThreads();
  }

  function toggleAttachments(): void {
    panels.toggleAttachments();
  }

  function openSearch(): void {
    if (!desktop) {
      searchInRoom(resolvedRoom, resolvedRoomId);
      return;
    }
    panels.toggleSearch();
  }

  $effect(() =>
    openRoomSearch.register(() => {
      if (!desktop) searchInRoom(resolvedRoom, resolvedRoomId);
      else if (!panels.searchOpen) panels.toggleSearch();
    })
  );

  function openPredecessor(): void {
    if (!roomSession.predecessor) return;
    void goto(
      // eslint-disable-next-line svelte/no-navigation-without-resolve -- roomSectionPath() resolves the route itself
      roomSectionPath(
        roomList.rooms,
        roomSession.predecessor.room_id,
        null,
        roomSession.predecessor.via
      )
    );
  }

  function startCall(): void {
    call.clearFailure();
    void call.join(
      resolvedRoomId,
      { microphone: !preferences.callMicrophoneMuted, camera: false },
      callSupport.fallbackUrl
    );
  }

  function joinCall(): void {
    void call.join(resolvedRoomId, prescreenMedia, callSupport.fallbackUrl);
  }
  const timelineCallbacks: TimelineCallbacks = {
    onMarkUnread: readActions.markUnreadFrom,
    onMatrixLink: handleMatrixLink,
    onCopyLink: copyEventLink,
    onSenderProfile: openProfile,
    onMentionUser: mentionUser,
    onRetrySend: conversation.retrySend,
    onCancelSend: conversation.cancelSend,
    get onToggleReaction() {
      return canReact ? conversation.toggleReaction : undefined;
    },
    onDelete: conversation.redact,
    get onReply() {
      return canPost ? conversation.reply : undefined;
    },
    onSwipeMembers: toggleMembers,
    onCancelContext: conversation.clearContext,
    onOpenThread: openThread,
    get onEdit() {
      return canPost ? conversation.edit : undefined;
    },
    onOpenMedia: (eventId) => mediaViewerState.open(eventId, () => timeline.items, jumpToEvent),
    onVotePoll: conversation.votePoll,
    onEndPoll: conversation.endPoll,
  };
</script>

<PageTitle title={pageTitle} />

{#snippet inlineEditor()}
  <InlineEdit {conversation} roomId={resolvedRoomId} />
{/snippet}

{#snippet predecessorNotice()}
  <RoomPredecessorNotice onOpen={openPredecessor} />
{/snippet}

{#snippet chat()}
  <div class="chat-column">
    {#key resolvedRoomId}
      <ChatBackground roomId={resolvedRoomId} />
      <TimelineList
        bind:this={timelineList}
        background={false}
        replyEventId={conversation.context?.kind === 'reply' ? conversation.context.eventId : null}
        editEventId={conversation.context?.kind === 'edit' ? conversation.context.eventId : null}
        inlineEditor={conversation.inlineEdit ? inlineEditor : undefined}
        {timeline}
        active={panels.threadRootId === null || threadInPanel}
        focusEventId={timelineEventId}
        {landingEventId}
        onLanded={landed}
        onReturnedToLatest={returnedToLatest}
        onRequestHistory={requestHistory}
        onRequestFuture={requestFuture}
        onRead={readActions.markRead}
        onFullyRead={readActions.setFullyRead}
        hasUnread={resolvedRoom === undefined || roomHasUnread}
        mentionEventIds={unreadMentions.ids}
        onLoadReadMarker={readActions.loadReadMarker}
        onRequestUnread={requestUnread}
        onResumeLive={resumeLive}
        onMarkRead={readActions.markAllRead}
        callbacks={timelineCallbacks}
        roomId={resolvedRoomId}
        members={memberLoader.members}
        onJumpToEvent={jumpToEvent}
        onReturnToPosition={savedPosition !== null ? returnToPosition : undefined}
        onJumpToLive={jumpToLive}
        readOnly={!canPost}
        canRedactOwn={roomSession.permissions?.can_redact_own ?? true}
        canRedactOthers={roomSession.permissions?.can_redact_others ?? false}
        canPin={roomSession.permissions?.can_pin ?? false}
        encrypted={resolvedRoom?.encrypted ?? null}
        currentUserId={core.session?.user_id ?? null}
        scrollLocked={memberProfile.open || receiptsOpen}
        {typingUsers}
        footTrailingVisible={showReceiptFooter && timelineAtBottom && latestReadBy.length > 0}
        bind:nearLatest={timelineAtBottom}
        timelineStart={roomSession.predecessor ? predecessorNotice : undefined}
      >
        {#snippet footTrailing()}
          {#if showReceiptFooter}
            <RoomReadReceipts
              bind:open={receiptsOpen}
              readers={latestReadBy}
              timestamps={latestReceiptItem?.read_timestamps}
              members={receiptMembers}
              visible={timelineAtBottom}
              onMemberProfile={openProfile}
            />
          {/if}
        {/snippet}
      </TimelineList>
    {/key}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="composer-dock"
      onfocusin={(event) => timelineList?.composerFocused(event)}
      onkeydown={(event) => timelineList?.composerKeydown(event)}
      {@attach publishComposerClearance}
    >
      <RoomComposerArea
        bind:composer
        {conversation}
        roomId={resolvedRoomId}
        {roomName}
        room={resolvedRoom}
        members={memberLoader.members}
        {roomSession}
        {tombstoneJoin}
        {rules}
        tombstoned={isTombstoned}
        mounted={composerMounted}
        {canPost}
        {canReact}
        onReplyStep={(direction) =>
          conversation.moveReply(timelineList?.stepReply(direction) ?? null)}
        onJumpToContext={jumpToEvent}
      />
    </div>
  </div>
{/snippet}

{#snippet roomHeader()}
  {#snippet headerActions()}
    <RoomHeaderActions
      {panels}
      {voiceView}
      direct={resolvedRoom?.is_direct ?? false}
      {desktop}
      widgetCount={roomSession.widgets.length}
      {canManageWidgets}
      threadsUnread={threads.activity.size}
      threadsOnly={phone}
    />
  {/snippet}
  <RoomHeader
    roomId={resolvedRoomId}
    {roomName}
    {roomAvatar}
    topic={roomTopic}
    encrypted={resolvedRoom?.encrypted ?? null}
    publicRoom={resolvedRoom ? isPublicRoom(resolvedRoom, roomList.rooms) : false}
    presence={dmPresence?.presence ?? null}
    isVoice={resolvedRoom?.room_kind === 'voice'}
    callParticipants={resolvedRoom?.call_participants ?? []}
    members={memberLoader.members}
    membersOpen={desktop ? panels.desktopMembersOpen : panels.membersOpen}
    joinRequests={joinRequests.unseen(resolvedRoomId).length > 0}
    searchOpen={panels.searchOpen}
    onCall={callOffered && !isVoiceRoom ? startCall : null}
    onToggleChat={isVoiceRoom ? () => (voiceChat.open = !voiceChat.open) : null}
    chatOpen={voiceChat.open}
    chatBeside={desktop}
    onBack={backToRoomList}
    {backUnread}
    onMembers={toggleMembers}
    onSearch={openSearch}
    onTopic={() => (topicOpen = true)}
    onHeaderClick={resolvedRoom ? () => (detailsOpen = true) : undefined}
    {phone}
    showMobileActions={mobileThreads}
    actions={headerActions}
  >
    {#snippet pins()}
      <RoomPinMenu
        bind:open={pinsOpen}
        triggerHidden={phone}
        roomId={resolvedRoomId}
        members={memberLoader.members}
        canPin={roomSession.permissions?.can_pin ?? false}
        onJump={jumpToEvent}
      />
    {/snippet}
    {#snippet menu()}
      <RoomHeaderMenu
        room={resolvedRoom ?? null}
        canInvite={roomSession.permissions?.can_invite ?? false}
        compact={!desktop || phone}
        onMarkRead={readActions.markRoomRead}
        onMarkUnread={readActions.markRoomUnread}
        onInvite={() => (inviteOpen = true)}
        onMembers={toggleMembers}
        onSettings={() => (settingsOpen = true)}
        onJumpToTime={() => (jumpOpen = true)}
        onClose={desktop ? backToRoomList : undefined}
        onAttachments={voiceView ? undefined : toggleAttachments}
        onThreads={phone && !voiceView && !mobileThreads ? toggleThreads : undefined}
        threadsUnread={threads.activity.size}
        onCall={mobileThreads && callOffered ? startCall : undefined}
        onNotifications={phone && !voiceView && !resolvedRoom?.is_direct
          ? () => panels.toggleNotifications()
          : undefined}
        onPins={phone ? () => (pinsOpen = true) : undefined}
        pinsUnread={roomPins.unread}
        onWidgets={phone && (roomSession.widgets.length > 0 || canManageWidgets)
          ? toggleWidgets
          : undefined}
        onRules={rules.view ? () => (rules.open = true) : undefined}
        onReport={() => (reportOpen = true)}
        onLeave={() => (leaveOpen = true)}
      />
    {/snippet}
  </RoomHeader>
{/snippet}

<main
  class="room-view"
  aria-label={i18n.t('timeline.label')}
  data-inset-owner={voiceView ? 'top' : 'top bottom'}
>
  {#if desktop}{@render roomHeader()}{/if}
  <div
    class={['timeline', { 'thread-covered': panels.threadRootId !== null && !threadInPanel }]}
    inert={panels.threadRootId !== null && !threadInPanel}
    bind:clientHeight={timelineHeight}
  >
    {#if !desktop}{@render roomHeader()}{/if}
    {#if callShown && (voiceView || !isVoiceRoom)}
      <RoomCallStage
        docked={!voiceView}
        ratio={callStageRatio}
        {timelineHeight}
        members={memberLoader.members}
        onInvite={roomSession.permissions?.can_invite ? () => (inviteOpen = true) : undefined}
      />
    {/if}
    {#if voiceView}
      {#if !callShown}
        <VoiceLobby
          participants={callParticipants}
          screenSharers={resolvedRoom?.screen_sharers ?? []}
          members={memberLoader.members}
          media={prescreenMedia}
          joining={call.lifecycle === 'joining'}
          canJoin={callable}
          hasPermission={callSupport.current?.can_join ?? false}
          hasFocus={callSupport.current?.has_focus ?? true}
          {roomName}
          selfId={core.session?.user_id ?? null}
          onChange={(media: CallMedia) => (prescreenMedia = media)}
          onJoin={joinCall}
          onOpenSettings={(event: MouseEvent) => openSettingsOver(event, 'calls')}
        />
      {/if}
    {:else}
      {@render chat()}
    {/if}
  </div>

  {#if panels.threadRootId !== null}
    {#key panels.threadRootId}
      <ThreadView
        roomId={resolvedRoomId}
        rootEventId={panels.threadRootId}
        focusEventId={threadEventId}
        sidePanel={threadInPanel}
        rootMessage={timeline.items.find((item) => item.event_id === panels.threadRootId)}
        {roomName}
        members={memberLoader.members}
        readOnly={!canPost}
        canRedactOwn={roomSession.permissions?.can_redact_own ?? true}
        canRedactOthers={roomSession.permissions?.can_redact_others ?? false}
        {canReact}
        canPin={roomSession.permissions?.can_pin ?? false}
        encrypted={resolvedRoom?.encrypted ?? null}
        onClose={closeThread}
        onRead={(rootId, item) => threads.markRead(rootId, item)}
        onSenderProfile={openProfile}
        onMatrixLink={handleMatrixLink}
        onCopyLink={copyEventLink}
      />
    {/key}
  {/if}

  {#if voiceChatBeside}
    <RoomVoiceChat covered={panels.threadRootId !== null && !threadInPanel} size={voiceChatWidth}>
      {@render chat()}
    </RoomVoiceChat>
  {/if}

  <RoomSidePanels
    {panels}
    room={resolvedRoom}
    roomId={resolvedRoomId}
    {desktop}
    {threads}
    {memberLoader}
    {roomSession}
    {canManageWidgets}
    onOpenThread={openThread}
    onJump={jumpToEvent}
    onMatrixLink={handleMatrixLink}
    onMemberProfile={openProfile}
  />

  {#if resolvedRoom}
    <RoomDetailsPanel
      bind:open={detailsOpen}
      {panels}
      room={resolvedRoom}
      {roomSession}
      {memberLoader}
      rules={rules.view}
      {rulesSourceName}
      onMatrixLink={handleMatrixLink}
      onMemberProfile={openProfile}
      onJump={jumpToEvent}
      onMarkRead={readActions.markRoomRead}
      onMarkUnread={readActions.markRoomUnread}
      onInvite={() => (inviteOpen = true)}
      onSettings={() => (settingsOpen = true)}
      onJumpToTime={() => (jumpOpen = true)}
      onSearch={openSearch}
      onReport={() => (reportOpen = true)}
      onLeave={() => (leaveOpen = true)}
      onOpenThread={openThread}
    />
  {/if}

  <RoomDialogs
    room={resolvedRoom}
    roomId={resolvedRoomId}
    {roomName}
    topic={roomTopic}
    bind:topicOpen
    bind:inviteOpen
    bind:jumpOpen
    bind:reportOpen
    bind:leaveOpen
    bind:settingsOpen
    onJump={jumpToEvent}
    onMatrixLink={handleMatrixLink}
  />

  <RoomRulesDialog
    {rules}
    {roomName}
    sourceName={rulesSourceName}
    isSpace={resolvedRoom?.room_kind === 'space'}
    onLeave={() => (leaveOpen = true)}
    onMatrixLink={handleMatrixLink}
  />

  <MentionProfile
    open={memberProfile.open}
    onOpenChange={(open: boolean) => {
      if (open) memberProfile.open = true;
      else closeProfile();
    }}
    userId={memberProfile.userId}
    anchor={memberProfile.anchor}
    member={memberLoader.members.find((member) => member.user_id === memberProfile.userId) ?? null}
    roomId={resolvedRoomId}
    ownPowerLevel={memberLoader.members.find((member) => member.user_id === core.session?.user_id)
      ?.power_level ?? 0}
    permissions={roomSession.permissions}
    powerTags={roomSession.powerTags}
    profile={memberProfile.profile}
    pmp={memberProfile.pmp}
    failed={memberProfile.failed}
    onMatrixLink={handleProfileLink}
    onPowerLevelChange={(target, userId, level) => {
      memberLoader.setPowerLevel(target, userId, level);
    }}
    onOpenMainAccount={() => {
      if (memberProfile.userId && memberProfile.anchor) {
        openProfile(memberProfile.userId, memberProfile.anchor);
      }
    }}
  />
</main>

<style>
  :global(.widgets-button) {
    position: relative;
  }

  .room-view {
    --ghost-hover: var(--surface-container-hover);
    --ghost-active: var(--surface-container-active);

    background: var(--surface-container);
    color: var(--surface-on-container);
    display: flex;
    flex: 1;
    height: 100%;
    min-height: 0;
    min-width: 0;
    position: relative;
  }

  .timeline {
    box-sizing: border-box;
    display: flex;
    flex: 1;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    min-width: 0;
    position: relative;
  }

  .timeline.thread-covered {
    inset: 0;
    pointer-events: none;
    position: absolute;
    visibility: hidden;
  }

  .chat-column {
    display: flex;
    flex: 1;
    flex-direction: column;
    isolation: isolate;
    min-height: 0;
    min-width: 0;
    position: relative;
  }

  .composer-dock {
    flex: 0 0 auto;
    padding-bottom: max(var(--space-200), var(--edge-inset-bottom));
  }

  .chat-column:has(> :global(.chat-background)) > .composer-dock {
    inset-block-end: 0;
    inset-inline: 0;
    position: absolute;
    z-index: 2;
  }

  @media (--app-layout) {
    .chat-column {
      --composer-tuck: var(--space-300);
    }

    .room-view {
      container-type: inline-size;
      display: grid;
      grid-auto-columns: auto;
      grid-auto-flow: column;
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: auto minmax(0, 1fr);
      overflow-x: clip;
    }

    /* `-1` would stop at the one explicit column, before the side panels. */
    .room-view > :global(.room-header) {
      grid-column: 1 / span 8;
      grid-row: 1;
    }

    .room-view > :global(:not(.room-header)) {
      grid-row: 2;
    }

    .timeline {
      height: auto;
      min-width: min(var(--room-column-min-width), 100cqi - var(--side-panel-min-width));
    }

    .room-view.room-view > :global(:is(aside, .thread-view.side-panel)) {
      flex-shrink: 1;
      max-width: calc(100cqi - var(--room-column-min-width));
      min-width: var(--side-panel-min-width);
    }

    .composer-dock {
      --composer-band: calc(var(--sidebar-footer-height) - 2 * var(--space-300));

      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      justify-content: flex-end;
      margin-block-start: calc(-1 * var(--composer-tuck));
      min-height: var(--sidebar-footer-height);
      padding-block: var(--space-300);
    }
  }
</style>
