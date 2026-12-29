<script lang="ts">
  import { roomPermissionsFor } from '#lib/rooms/room-permissions.svelte.js';
  import { onDestroy, tick, untrack } from 'svelte';
  import XIcon from 'phosphor-svelte/lib/XIcon';
  import PageTitle from '#lib/ui/primitives/PageTitle.svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';

  import { useCoreClient } from '#lib/core/context.js';
  import { personaSpaces } from '#lib/features/composer/persona-spaces.js';
  import { eventTimelinePath } from '#lib/features/room/event-timeline.js';
  import { resolveForumLink } from './forum-link.js';
  import ConversationComposer from '#lib/features/room/conversation/ConversationComposer.svelte';
  import ThreadView from '#lib/features/room/conversation/ThreadView.svelte';
  import { Conversation } from '#lib/features/room/conversation/conversation.svelte.js';
  import {
    provideRoomMediaPreviews,
    RoomMediaPreviews,
  } from '#lib/features/room/media/room-media-previews.svelte.js';
  import RoomMemberProfileCard from '#lib/features/room/members/RoomMemberProfileCard.svelte';
  import { RoomMemberProfile } from '#lib/features/room/members/room-member-profile.svelte.js';
  import { RoomPowerTags } from '#lib/features/room/settings/room-power-tags.svelte.js';
  import { donateSentMessage } from '#lib/features/share/donate-sent-message.js';
  import {
    PinnedEvents,
    pinErrorMessage,
    providePinnedEvents,
  } from '#lib/features/room/timeline/pinned-events.svelte.js';
  import {
    backToRoomList,
    leaveRoomView,
    searchInRoom,
    trackRoomEntry,
  } from '#lib/features/room/room-navigation.js';
  import TimelineReadReceipt from '#lib/features/room/timeline/TimelineReadReceipt.svelte';
  import MessageContextMenu from '#lib/features/room/messages/MessageContextMenu.svelte';
  import {
    OpenMessageMenu,
    provideMessageMenu,
  } from '#lib/features/room/messages/message-menu-open.svelte.js';
  import { countNotificationsElsewhere } from '#lib/features/inbox/inbox.js';
  import { i18n } from '#lib/i18n.js';
  import { usePersonaStore } from '#lib/personas/personas.svelte.js';
  import { findRoomByPathId, useRoomList } from '#lib/rooms/room-list.svelte.js';
  import RoomBannerStrip from '#lib/features/room/RoomBannerStrip.svelte';
  import LeaveRoomDialog from '#lib/features/room/LeaveRoomDialog.svelte';
  import RoomRulesBanner from '#lib/features/room/RoomRulesBanner.svelte';
  import RoomRulesDialog from '#lib/features/room/RoomRulesDialog.svelte';
  import { RoomRules, provideRoomRulesOpener } from '#lib/features/room/room-rules.svelte.js';
  import { copyRoomLink } from '#lib/rooms/permalink.js';
  import { RoomMemberLoader } from '#lib/rooms/room-members.svelte.js';
  import { preferences } from '#lib/settings/preferences.svelte.js';
  import { readText, writeText } from '#lib/platform/local-json.js';
  import { afterOverlayPops, holdOverlayBack } from '#lib/platform/overlay-back.svelte.js';
  import { BREAKPOINTS } from '#lib/ui/breakpoints.js';
  import { AppLayout } from '#lib/ui/app-layout.svelte.js';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';
  import TextInput from '#lib/ui/primitives/TextInput.svelte';
  import { toasts } from '#lib/ui/toasts.svelte.js';

  import { filterThreads, MAX_PINNED, sortThreads, type ForumView } from './forum-threads';
  import { ForumThreads } from './forum-threads.svelte.js';
  import type { ForumThreadCallbacks } from './forum-thread-callbacks';
  import ForumHeader from './ForumHeader.svelte';
  import ForumThreadList from './ForumThreadList.svelte';
  import ForumToolbar from './ForumToolbar.svelte';

  const LAYOUT_KEY = 'sable-forum-layout';
  const AUTO_FILL_ROUNDS = 10;
  const FORUM_TITLE_MAX = 150;

  interface Props {
    roomId: string;
  }

  let { roomId }: Props = $props();

  const core = useCoreClient();
  const roomPermissions = roomPermissionsFor(core);
  trackRoomEntry();
  const personas = usePersonaStore();
  const roomList = useRoomList();
  const messageMenu = provideMessageMenu(new OpenMessageMenu());
  const forumThreads = new ForumThreads(core);
  const appLayout = new AppLayout();
  const memberLoader = new RoomMemberLoader(
    core,
    () => resolvedRoomId,
    () => threadRootId !== null
  );
  const memberProfile = new RoomMemberProfile(core, roomList);
  onDestroy(() => memberProfile.close());
  const powerTags = new RoomPowerTags(core, () => resolvedRoomId);
  const pinnedEvents = new PinnedEvents(core.rpc.timeline);
  providePinnedEvents(pinnedEvents);
  const rules = new RoomRules(core.rpc);
  rules.follow(core, () => resolvedRoomId);
  provideRoomRulesOpener(() => {
    if (rules.view) rules.open = true;
  });
  const mediaPreviews = provideRoomMediaPreviews(
    new RoomMediaPreviews(() => resolvedRoom?.join_rule ?? null)
  );

  let resolvedRoom = $derived(findRoomByPathId(roomList.rooms, roomId));
  let resolvedRoomId = $derived(resolvedRoom?.room_id ?? roomId);
  let roomName = $derived(resolvedRoom?.name ?? roomId);
  let backUnread = $derived(
    countNotificationsElsewhere(roomList.rooms, resolvedRoomId, roomList.badgeUnreadFor)
  );
  let roomAvatar = $derived(resolvedRoom?.avatar_url ?? null);
  let threadRootId = $derived.by<string | null>(() => {
    void resolvedRoomId;
    return null;
  });
  let linkedEventId = $derived(page.url.searchParams.get('event') ?? page.state.notified ?? null);
  let drawerCovered = $derived(appLayout.drawerCovers(page.state));
  let linkedThreadId = $derived(page.url.searchParams.get('thread'));
  let openedLinkedThread: string | null = null;
  let handledLinkedThread: string | null = null;
  let threadEventId = $state<string | null>(null);
  const sidePanels = new MediaQuery(BREAKPOINTS.sidePanels);
  let threadInPanel = $derived(sidePanels.current && preferences.threadPresentation === 'panel');
  let permissions = $derived(roomPermissions.get(resolvedRoomId));
  let latestEventId = $derived.by(() => {
    const items = forumThreads.roomTimeline.items;
    for (let index = items.length - 1; index >= 0; index -= 1) {
      const eventId = items[index]?.event_id;
      if (eventId != null) return eventId;
    }
    return null;
  });
  let autoFills = 0;
  let view = $state.raw<ForumView>({
    sort: 'active',
    layout: readText(LAYOUT_KEY) === 'gallery' ? 'gallery' : 'list',
  });
  let query = $state('');
  let composing = $state(false);
  let composeArea = $state<HTMLElement>();
  let threads = $derived(sortThreads(filterThreads(forumThreads.threads, query), view.sort));
  let canPost = $derived(!rules.blocking && (permissions?.can_post ?? true));
  let canReact = $derived(!rules.blocking && (permissions?.can_react ?? true));
  let leaveOpen = $state(false);
  let rulesSourceName = $derived.by(() => {
    const source = rules.shown?.source_room_id;
    if (!source || source === resolvedRoomId) return null;
    return roomList.byId(source)?.name ?? source;
  });

  const conversation = new Conversation({
    core,
    personas,
    timeline: forumThreads.roomTimeline,
    roomId: () => resolvedRoomId,
    spaceIds: (id) => personaSpaces(roomList, id, page.params.spaceId).order,
    encrypted: () => resolvedRoom?.encrypted ?? null,
    publicRoom: () => resolvedRoom?.join_rule === 'public',
    canRedactOwn: () => permissions?.can_redact_own ?? true,
    findItem: (eventId) => forumThreads.threads.find((thread) => thread.eventId === eventId)?.item,
    afterSend: (id) => {
      composing = false;
      donateSentMessage(core, roomList.byId(id));
    },
  });
  let composerShown = $derived(composing || conversation.context !== null);
  let composerOpen = $derived(canPost && (composerShown || conversation.sendingEdit));

  $effect(() => {
    autoFills = 0;
    const id = resolvedRoomId;
    void untrack(() => forumThreads.start(id));
    return () => {
      void forumThreads.stop();
    };
  });

  $effect(() => {
    if (forumThreads.error || forumThreads.threads.length > 0) return;
    if (forumThreads.loading || forumThreads.backwardPagination !== 'idle') return;
    if (autoFills >= AUTO_FILL_ROUNDS) return;
    autoFills += 1;
    forumThreads.paginateBackward(50).catch((error: unknown) => {
      console.warn('[sable forum] loading threads failed', error);
    });
  });

  $effect(() => {
    void resolvedRoomId;
    untrack(() => conversation.followRoom());
    memberProfile.close();
    composing = false;
    query = '';
    openedLinkedThread = null;
    handledLinkedThread = null;
  });

  $effect(() => {
    void pinnedEvents.load(resolvedRoomId);
  });

  $effect(() => {
    forumThreads.loadListedReactions();
  });

  $effect(() => {
    void mediaPreviews.load(resolvedRoomId);
  });

  $effect(() => {
    const root = linkedThreadId;
    if (root?.startsWith('$')) {
      if (!drawerCovered && handledLinkedThread !== root) {
        handledLinkedThread = root;
        openedLinkedThread = root;
        threadRootId = root;
        threadEventId = null;
      }
      return;
    }
    handledLinkedThread = null;
    if (openedLinkedThread !== null) {
      if (untrack(() => threadRootId) === openedLinkedThread) {
        threadRootId = null;
        threadEventId = null;
      }
      openedLinkedThread = null;
    }
    const target = linkedEventId;
    const targetRoomId = resolvedRoomId;
    if (target === null) return;
    threadRootId = null;
    threadEventId = null;
    let active = true;
    const readSource = (eventId: string) =>
      core.rpc.timeline
        .eventSource({ room_id: targetRoomId, event_id: eventId, include_original: false })
        .then(({ source }) => source);
    void resolveForumLink(readSource, target)
      .then((linked) => {
        if (!active) return;
        threadRootId = linked.rootEventId;
        threadEventId = linked.eventId;
      })
      .catch((error: unknown) => {
        if (!active) return;
        console.debug('[sable forum] linked event unavailable', error);
        // eslint-disable-next-line svelte/no-navigation-without-resolve -- eventTimelinePath resolves the route
        void goto(`${eventTimelinePath(targetRoomId)}&event=${encodeURIComponent(target)}`, {
          replace: true,
        });
      });
    return () => {
      active = false;
    };
  });

  let wasEditing = false;
  $effect(() => {
    const editing = conversation.context?.kind === 'edit';
    if (wasEditing && !editing) conversation.forumTitle = '';
    wasEditing = editing;
  });

  $effect(() => {
    roomPermissions.load(resolvedRoomId).catch((error: unknown) => {
      console.warn('[sable forum] loading permissions failed', error);
    });
  });

  async function markRead(eventId: string): Promise<void> {
    await core.rpc.timeline.markRead({
      room_id: resolvedRoomId,
      event_id: eventId,
      thread_root: null,
      subscription: forumThreads.roomTimeline.subscriptionId,
      fully_read: false,
    });
  }

  function openThread(eventId: string): void {
    threadRootId = eventId;
    threadEventId = null;
    openedLinkedThread = null;
    void clearLinkedEvent();
  }

  function editThread(thread: (typeof forumThreads.threads)[number]): void {
    conversation.edit(thread.eventId, thread.preview, thread.html, thread.mediaCaption);
  }

  function reactToPost(eventId: string, key: string): void {
    conversation
      .react(eventId, key)
      .then(() => forumThreads.refreshReactions(eventId))
      .catch((error: unknown) => {
        console.warn('[sable forum] reacting to a post failed', error);
        toasts.error(i18n.t('errors.actionFailed'));
      });
  }

  function deleteThread(eventId: string, reason: string | null): void {
    void core.rpc.messages
      .deleteThread({ room_id: resolvedRoomId, root_event_id: eventId, reason })
      .catch((error: unknown) => {
        console.warn('[sable forum] deleting a thread failed', error);
        toasts.error(i18n.t('errors.actionFailed'));
      });
  }

  function togglePin(eventId: string): void {
    const shown = forumThreads.threads.filter((thread) => pinnedEvents.has(thread.eventId));
    if (!pinnedEvents.has(eventId) && shown.length >= MAX_PINNED) {
      toasts.info(i18n.t('forum.pinLimit', { count: MAX_PINNED }));
      return;
    }
    pinnedEvents.toggle(resolvedRoomId, eventId).catch((error: unknown) => {
      console.warn('[sable forum] pinning a thread failed', error);
      toasts.error(pinErrorMessage(error));
    });
  }

  function copyEventLink(eventId: string, format?: 'matrix' | 'external'): void {
    void copyRoomLink(
      core,
      { room_id: resolvedRoomId, canonical_alias: resolvedRoom?.canonical_alias ?? null },
      eventId,
      format
    );
  }

  function canDeleteThread(thread: (typeof forumThreads.threads)[number]): boolean {
    return (
      (permissions?.can_redact_others ?? false) ||
      (thread.replyCount === 0 && thread.isOwn && (permissions?.can_redact_own ?? true))
    );
  }

  const threadCallbacks: ForumThreadCallbacks = {
    onOpen: openThread,
    get onEdit() {
      return canPost ? editThread : undefined;
    },
    onDelete: deleteThread,
    get onReact() {
      return canReact ? reactToPost : undefined;
    },
    onCopyLink: copyEventLink,
    get onPin() {
      return permissions?.can_pin ? togglePin : undefined;
    },
  };

  holdOverlayBack(() => threadRootId !== null, closeThread);

  function closeThread(): void {
    // A vote cast inside the post went through the thread's own timeline.
    if (threadRootId !== null) void forumThreads.refreshReactions(threadRootId);
    threadRootId = null;
    threadEventId = null;
    openedLinkedThread = null;
    const { href } = page.url;
    void afterOverlayPops().then(() => {
      if (href === page.url.href) void clearLinkedEvent();
    });
  }

  function clearLinkedEvent(): Promise<void> | undefined {
    if (!page.url.searchParams.has('event') && !linkedThreadId && !page.state.notified) return;
    const url = new URL(page.url.href);
    url.searchParams.delete('event');
    url.searchParams.delete('thread');
    const state = page.state.notified ? { ...page.state, notified: undefined } : page.state;
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- rewrites the query of the current, already resolved URL
    return goto(`${url.pathname}${url.search}`, {
      replace: true,
      reset: false,
      state,
      persistState: page.state.mobileDrawer !== undefined,
    });
  }

  function loadMoreThreads(): void {
    forumThreads.paginateBackward(30).catch((error: unknown) => {
      console.warn('[sable forum] loading threads failed', error);
    });
  }

  function setView(next: ForumView): void {
    view = next;
    writeText(LAYOUT_KEY, next.layout);
  }

  async function startThread(): Promise<void> {
    const title = query.trim().slice(0, FORUM_TITLE_MAX);
    if (title !== '' && conversation.forumTitle === '') conversation.forumTitle = title;
    query = '';
    composing = true;
    await tick();
    composeArea?.querySelector('input')?.focus();
  }

  function submitSearch(): void {
    if (!canPost || query.trim() === '' || threads.length > 0 || forumThreads.canLoadMore) return;
    void startThread();
  }

  function closeComposer(): void {
    composing = false;
    conversation.clearContext();
  }

  // A search or a ranking is only right once every thread is loaded.
  $effect(() => {
    if (view.sort === 'active' && query.trim() === '') return;
    if (forumThreads.error || !forumThreads.canLoadMore) return;
    if (forumThreads.loading || forumThreads.backwardPagination !== 'idle') return;
    untrack(loadMoreThreads);
  });

  async function findJustSent(body: string, sentAfter: number): Promise<string | null> {
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
      const created = forumThreads.roomTimeline.items.find(
        (candidate) =>
          candidate.is_own &&
          candidate.event_id !== null &&
          candidate.thread_root === null &&
          candidate.thread_summary === null &&
          candidate.timestamp >= sentAfter &&
          'body' in candidate.content &&
          candidate.content.body === body
      );
      if (created?.event_id) return created.event_id;
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
    }
    return null;
  }

  const sendMessage: typeof conversation.sendMessage = async (
    targetRoomId,
    body,
    formatted,
    mentions
  ) => {
    const sentAfter = Date.now();
    const result = await conversation.sendMessage(targetRoomId, body, formatted, mentions);
    if (result !== undefined) return result;
    const eventId = await findJustSent(body, sentAfter);
    if (eventId) threadRootId = eventId;
    return result;
  };
</script>

<PageTitle title={roomName} />

<TimelineReadReceipt
  timeline={forumThreads.roomTimeline}
  visibleEventId={latestEventId}
  onRead={markRead}
  enabled={threadRootId === null || threadInPanel}
/>
<MessageContextMenu menu={messageMenu} />

<main class="forum-page" aria-label={i18n.t('forum.label')} data-inset-owner="top">
  <div
    class={['forum-main', { 'thread-covered': threadRootId !== null && !threadInPanel }]}
    inert={threadRootId !== null && !threadInPanel}
  >
    <ForumHeader
      roomId={resolvedRoomId}
      {roomName}
      {roomAvatar}
      onBack={backToRoomList}
      {backUnread}
      onSearch={() => searchInRoom(resolvedRoom, resolvedRoomId)}
      onEventTimeline={preferences.developerTools
        ? () => {
            // eslint-disable-next-line svelte/no-navigation-without-resolve -- eventTimelinePath() resolves the route itself
            void goto(eventTimelinePath(resolvedRoomId));
          }
        : undefined}
    />
    <RoomBannerStrip roomId={resolvedRoomId} />
    {#if rules.blocking}
      <RoomRulesBanner onView={() => (rules.open = true)} />
    {/if}
    <div class="forum-content">
      <ForumToolbar
        bind:query
        {view}
        onView={setView}
        onSubmit={submitSearch}
        onCreate={canPost ? () => void startThread() : undefined}
      />
      {#if composerOpen}
        <div
          class="forum-compose-area"
          style:display={composerShown ? null : 'none'}
          bind:this={composeArea}
        >
          <div class="forum-compose-title">
            <TextInput
              bind:value={conversation.forumTitle}
              maxlength={FORUM_TITLE_MAX}
              placeholder={i18n.t('forum.titlePlaceholder')}
              aria-label={i18n.t('forum.titleLabel')}
            />
            <IconButton variant="ghost" label={i18n.t('common.close')} onclick={closeComposer}>
              <XIcon />
            </IconButton>
          </div>
          <ConversationComposer
            {conversation}
            roomId={resolvedRoomId}
            onSend={sendMessage}
            {roomName}
          />
        </div>
      {/if}
      <ForumThreadList
        {threads}
        failed={forumThreads.error}
        onRetry={() => void forumThreads.retry()}
        loading={forumThreads.loading || forumThreads.backwardPagination === 'loading'}
        canLoadMore={forumThreads.canLoadMore}
        callbacks={threadCallbacks}
        canDelete={canDeleteThread}
        roomId={resolvedRoomId}
        onLoadMore={loadMoreThreads}
        isPinned={(eventId) => pinnedEvents.has(eventId)}
        layout={view.layout}
        filtered={query.trim() !== ''}
        onCreate={canPost ? () => void startThread() : undefined}
      />
    </div>
  </div>

  {#if threadRootId !== null}
    {#key `${resolvedRoomId}:${threadRootId}`}
      <ThreadView
        roomId={resolvedRoomId}
        rootEventId={threadRootId}
        focusEventId={threadEventId}
        sidePanel={threadInPanel}
        backLabel={i18n.t('forum.backToForum')}
        rootMessage={forumThreads.roomTimeline.items.find((item) => item.event_id === threadRootId)}
        {roomName}
        members={memberLoader.members}
        readOnly={!canPost}
        canRedactOwn={permissions?.can_redact_own ?? true}
        canRedactOthers={permissions?.can_redact_others ?? false}
        {canReact}
        canPin={permissions?.can_pin ?? false}
        encrypted={resolvedRoom?.encrypted ?? null}
        onSenderProfile={memberProfile.openProfile}
        onMatrixLink={memberProfile.openLink}
        onCopyLink={copyEventLink}
        onClose={closeThread}
      />
    {/key}
  {/if}

  <RoomMemberProfileCard
    card={memberProfile}
    roomId={resolvedRoomId}
    members={memberLoader.members}
    {permissions}
    powerTags={powerTags.current}
  />
</main>

<RoomRulesDialog
  {rules}
  {roomName}
  sourceName={rulesSourceName}
  isSpace={false}
  onLeave={() => (leaveOpen = true)}
  onMatrixLink={memberProfile.openLink}
/>

<LeaveRoomDialog
  open={leaveOpen}
  room={resolvedRoom ?? null}
  onOpenChange={(open: boolean) => {
    leaveOpen = open;
  }}
  onLeft={leaveRoomView}
/>

<style>
  .forum-page {
    display: flex;
    flex: 1;
    height: 100%;
    min-height: 0;
    min-width: 0;
    position: relative;
  }

  .forum-main {
    box-sizing: border-box;
    display: flex;
    flex: 1;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    min-width: 0;
  }

  .thread-covered {
    inset: 0;
    pointer-events: none;
    position: absolute;
    visibility: hidden;
  }

  .forum-content {
    display: flex;
    flex: 1;
    flex-direction: column;
    margin: 0 auto;
    max-width: 60rem;
    min-height: 0;
    min-width: 0;
    width: 100%;
  }

  .forum-compose-area {
    flex: 0 0 auto;
    padding: var(--space-200) var(--space-400);
  }

  .forum-compose-area :global(.composer-stack) {
    width: 100%;
  }

  .forum-compose-title {
    align-items: center;
    display: flex;
    gap: var(--space-200);
    margin-bottom: var(--space-200);
  }
</style>
