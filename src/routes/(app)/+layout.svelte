<script lang="ts">
  import { mediaPreviewSettings } from '#lib/settings/media-previews.svelte.js';
  import { onDestroy, onMount, type Snippet, untrack } from 'svelte';
  import { page } from '$app/state';
  import AppShell from '#lib/features/sidebar/AppShell.svelte';
  import LazyModule from '#lib/ui/LazyModule.svelte';
  import { followSettingsLink } from '#lib/settings/settings-navigation.js';
  import { AppLayout } from '#lib/ui/app-layout.svelte.js';
  import { useCoreClient } from '#lib/core/context.js';
  import {
    findRoomByPathId,
    provideRoomList,
    RoomList,
    roomListOptions,
  } from '#lib/rooms/room-list.svelte.js';
  import { HOME_SECTION, rememberLastRoom } from '#lib/rooms/last-room.js';
  import { provideSpaceSidebar, SpaceSidebar } from '#lib/spaces/sidebar-layout.svelte.js';
  import { OpenRoomSearch, provideOpenRoomSearch } from '#lib/features/room/room-panels.svelte.js';
  import { PersonaStore, providePersonaStore } from '#lib/personas/personas.svelte.js';
  import { Bookmarks, provideBookmarks } from '#lib/rooms/bookmarks.svelte.js';
  import { provideThreadSidebar, ThreadSidebar } from '#lib/rooms/thread-sidebar.svelte.js';
  import { provideRecentReactions, RecentReactions } from '#lib/emoji/recents.svelte.js';
  import { JoinRequests, provideJoinRequests } from '#lib/rooms/join-requests.svelte.js';
  import { provideStickerHistory, StickerHistory } from '#lib/emoji/sticker-history.svelte.js';
  import {
    LiveLocationSharing,
    provideLiveLocationSharing,
  } from '#lib/features/room/live-location.svelte.js';
  import { EventItems, provideEventItems } from '#lib/features/room/messages/event-items.svelte.js';
  import {
    provideRoomScopes,
    RoomScopes,
  } from '#lib/features/room/messages/message-scope.svelte.js';
  import { revealRoomListOnBack } from '#lib/features/room/room-navigation.js';
  import { dismissedInvites } from '#lib/rooms/dismissed-invites.svelte.js';
  import { presenceSharing } from '#lib/rooms/presence-sharing.svelte.js';
  import { presenceOverride } from '#lib/rooms/presence-override.svelte.js';
  import { dmSpaces } from '#lib/rooms/dm-spaces.svelte.js';
  import { spaceNotifications } from '#lib/rooms/space-notifications.svelte.js';
  import { profileOverrides } from '#lib/profile/profile-overrides.svelte.js';
  import { supporter } from '#lib/supporter/supporter.svelte.js';
  import { PresenceStore, providePresenceStore } from '#lib/rooms/presence.svelte.js';
  import { afterNavigate, goto, onNavigate } from '$app/navigation';
  import { uploadProgress } from '#lib/platform/upload-progress.js';
  import { tabTransition } from '#lib/ui/tab-transition.js';
  import { resolve } from '$app/paths';
  import { i18n } from '#lib/i18n.js';
  import { clearDrafts } from '#lib/composer/composer-drafts.svelte.js';
  import { resetUrlPreviews } from '#lib/rooms/link-preview-cache.js';
  import { rememberAfterLogin } from '#lib/auth/after-login.js';
  import { hasPendingSetup } from '#lib/features/auth/setup/setup-record.js';
  import { readText, writeText } from '#lib/platform/local-json.js';
  import { forgetLeftNativeConversations } from '#lib/platform/native-notifications.js';
  import { followExternalLink } from '#lib/platform/external-links.js';
  import { windowActivity } from '#lib/platform/window-activity.js';
  import { keepStorage, storageDegradation } from '#lib/platform/persistent-storage.js';
  import { startSystemBarSync } from '#lib/platform/system-bars.js';
  import { installAndroidBack } from '#lib/platform/android-back.js';
  import { preferences, setPreference } from '#lib/settings/preferences.svelte.js';
  import { accountSync } from '#lib/settings/account-sync.svelte.js';
  import { selectSettingsAccount } from '#lib/settings/account-settings.js';
  import {
    draftsDocumentFor,
    settingsDocument,
    workspaceDocument,
  } from '#lib/settings/sync-documents.js';
  import { syncDesktopNotificationSound } from '#lib/features/notifications/desktop-sound.svelte.js';
  import {
    NotificationCenter,
    provideNotificationCenter,
  } from '#lib/features/notifications/notifications.svelte.js';
  import { CallSession, provideCallSession } from '#lib/features/call/call-session.svelte.js';
  import CommandPalette from '#lib/ui/shortcuts/CommandPalette.svelte';
  import ToastRegion from '#lib/ui/ToastRegion.svelte';
  import InAppBanners from '#lib/features/notifications/InAppBanners.svelte';
  import { toasts } from '#lib/ui/toasts.svelte.js';
  import ShareTargetSheet from '#lib/features/share/ShareTargetSheet.svelte';
  import { ShareInbox } from '#lib/features/share/share-inbox.svelte.js';
  import ShortcutsHelpDialog from '#lib/ui/shortcuts/ShortcutsHelpDialog.svelte';
  import { paletteState, shortcutsHelpState } from '#lib/ui/shortcuts/palette-state.svelte.js';
  import FindOrJoinDialog from '#lib/features/room/discovery/FindOrJoinDialog.svelte';
  import MediaViewerHost from '#lib/ui/media/MediaViewerHost.svelte';
  import ZooAlertControls from '#lib/features/sidebar/ZooAlertControls.svelte';
  import { trackAppShortcuts } from '#lib/features/sidebar/app-shortcuts.svelte.js';
  import { trackCallSounds } from '#lib/features/call/call-sounds.svelte.js';
  import { trackNotificationPolicy } from '#lib/features/notifications/notification-policy.svelte.js';
  import { NotificationRouter } from '#lib/features/notifications/notification-router.svelte.js';
  import { trackPushRegistration } from '#lib/features/notifications/push-registration.svelte.js';
  import { trackPushRoomNames } from '#lib/features/notifications/push-room-names.svelte.js';
  import { trackSharedContent } from '#lib/features/share/shared-content.svelte.js';
  import { trackPresence } from '#lib/rooms/presence-publishing.svelte.js';
  import { trackSearchOptions } from '#lib/search/search-options.svelte.js';
  import AppStatus from '#lib/features/sidebar/AppStatus.svelte';
  import { trackShellMenu } from '#lib/features/sidebar/shell-menu.svelte.js';
  import { CallAnswering } from '#lib/features/call/call-answering.svelte.js';
  import CallOverlays from '#lib/features/call/CallOverlays.svelte';
  import { trackCallSession } from '#lib/features/call/call-session-effects.svelte.js';
  import { trackUnreadIndicators } from '#lib/features/notifications/unread-indicators.svelte.js';
  import { trackCoreOptions } from '#lib/settings/core-options.svelte.js';

  interface Props {
    children: Snippet;
  }

  let { children }: Props = $props();
  const core = useCoreClient();
  const roomList = new RoomList(core);
  provideRoomList(roomList);
  const threadSidebar = new ThreadSidebar(core);
  provideThreadSidebar(threadSidebar);
  $effect(() => {
    roomList.setOptions(roomListOptions());
  });
  $effect(() => {
    uploadProgress.report(core.uploads ?? { loaded: 0, total: 0, failed: false });
  });
  const spaceSidebar = new SpaceSidebar();
  provideSpaceSidebar(spaceSidebar);
  const openRoomSearch = new OpenRoomSearch();
  provideOpenRoomSearch(openRoomSearch);
  providePersonaStore(new PersonaStore(core));
  const bookmarks = new Bookmarks(core);
  provideBookmarks(bookmarks);
  onDestroy(() => bookmarks.dispose());
  provideRecentReactions(new RecentReactions(core));
  provideJoinRequests(new JoinRequests(core, roomList));
  const stickerHistory = new StickerHistory(core);
  provideStickerHistory(stickerHistory);
  provideEventItems(new EventItems(core.rpc.timeline, () => core.session?.user_id ?? null));
  const liveLocation = new LiveLocationSharing(core);
  provideLiveLocationSharing(liveLocation);
  onDestroy(() => liveLocation.dispose());
  const roomScopes = new RoomScopes(core);
  provideRoomScopes(roomScopes);
  onDestroy(() => roomScopes.dispose());
  const presence = new PresenceStore();
  providePresenceStore(presence);
  const notifications = new NotificationCenter();
  provideNotificationCenter(notifications);
  const callSession = new CallSession(core, {
    roomName: (roomId) => roomList.byId(roomId)?.name,
  });
  provideCallSession(callSession);
  trackCallSession(core, callSession);
  onMount(syncDesktopNotificationSound);
  $effect.pre(() => {
    const accountId = core.session?.account_id;
    if (accountId) selectSettingsAccount(accountId);
    else if (core.status === 'signed-out') selectSettingsAccount(null);
  });
  const callAnswering = new CallAnswering(core, roomList, callSession);
  callAnswering.track();
  const shareInbox = new ShareInbox();

  let openRoomId = $derived(findRoomByPathId(roomList.rooms, page.params.roomId)?.room_id ?? null);

  let routeAccountId = $state<string | null>(null);
  afterNavigate(() => {
    routeAccountId = core.session?.account_id ?? null;
  });
  $effect(() => {
    if (routeAccountId === null && core.session) routeAccountId = core.session.account_id;
  });
  let previousAccountRoute = $derived(
    routeAccountId !== null &&
      core.session !== null &&
      core.session.account_id !== routeAccountId &&
      (page.params.roomId !== undefined || page.params.spaceId !== undefined)
  );
  $effect(() => {
    if (previousAccountRoute) void goto(resolve('/(app)/rooms'), { replace: true });
  });

  $effect(() => {
    const userId = core.session?.user_id;
    if (core.status !== 'ready' || !userId) return;

    let cancelled = false;
    void core
      .userProfile(userId)
      .then((profile) => {
        if (!cancelled) setPreference('loadingAnimal', profile.animal?.is_animal ?? '');
      })
      .catch((error: unknown) => {
        console.debug('[sable profile] own profile not loaded', error);
      });
    return () => {
      cancelled = true;
    };
  });

  const notificationRouter = new NotificationRouter(core, roomList, callAnswering.fromNotification);

  const appLayout = new AppLayout();
  onNavigate((navigation) => tabTransition(navigation, !appLayout.current));

  trackShellMenu(core, appLayout);

  let wasSignedIn = false;

  $effect(() => {
    const login = resolve('login');
    if (core.status === 'ready') wasSignedIn = true;
    if (core.status === 'signed-out' && !page.url.pathname.startsWith(login)) {
      untrack(clearDrafts);
      resetUrlPreviews();
      const account = core.accounts.find(
        (account) => account.account_id === core.reauthenticationAccountId
      );
      if (account || !wasSignedIn) rememberAfterLogin(page.url);
      const target = account
        ? resolve(
            `login?reauth=${encodeURIComponent(account.account_id)}&server=${encodeURIComponent(account.homeserver)}`
          )
        : login;
      void goto(target, { replace: true });
    }
  });

  $effect(() => {
    document.documentElement.dataset.underlineLinks = preferences.underlineLinks ? 'on' : 'off';
  });

  const syncDocuments = $derived([
    settingsDocument,
    workspaceDocument(spaceSidebar, stickerHistory),
    draftsDocumentFor(core.session?.account_id ?? ''),
  ]);

  $effect(() => {
    void core.accountRevision;
    if (core.status !== 'ready' || !preferences.settingsSync) return;

    return accountSync.start(core, syncDocuments);
  });

  $effect(() => {
    const session = core.session;
    if (core.status !== 'ready' || !session) return;
    if (hasPendingSetup({ getItem: readText }, session.user_id, session.device_id)) {
      void goto(resolve('setup'));
    }
  });

  for (const index of untrack(() => [...syncDocuments.keys()])) {
    $effect(() => {
      const synced = syncDocuments[index];
      if (synced) accountSync.push(synced);
    });
  }

  trackUnreadIndicators(roomList);
  trackCallSounds(callSession, roomList);

  $effect(() => {
    // The bars only matter once the shell paints under them; the observer then
    // re-samples on navigation, overlays and theme swaps by itself.
    if (core.status !== 'ready') return;
    return startSystemBarSync();
  });

  $effect(() =>
    installAndroidBack({
      pathname: () => page.url.pathname,
      homePath: resolve('/(app)/rooms'),
      goHome: () => void goto(resolve('/(app)/rooms'), { replace: true }),
      goUp: revealRoomListOnBack,
      staysOpen: () => callSession.active,
    })
  );

  const onClick = (event: MouseEvent): void => {
    const target = event.target;
    if (!(target instanceof Element)) return;

    const anchor = target.closest<HTMLAnchorElement>('a');
    if (!anchor) return;

    const section = anchor.dataset.settingsLink;
    if (section !== undefined) {
      followSettingsLink(event, section, anchor.dataset.settingsLinkFocus, appLayout.current);
      return;
    }

    followExternalLink(event, anchor);
  };

  trackNotificationPolicy(core);
  trackSearchOptions(core);

  trackCoreOptions(core);
  trackPresence(core);
  trackPushRegistration(core);

  $effect(() => {
    if (core.status === 'ready') void keepStorage();
  });

  $effect(() => {
    if (core.status !== 'ready') return;
    void storageDegradation().then((degradation) => {
      if (degradation === null) return;
      const key = `sable.storage-notice.${degradation}`;
      if (readText(key) !== null) return;
      writeText(key, '1');
      toasts.info(
        degradation === 'low-space'
          ? i18n.t('errors.storageLowSpace')
          : i18n.t('errors.storageNotPersistent')
      );
    });
  });

  notificationRouter.track();
  trackSharedContent(shareInbox);
  trackPushRoomNames(roomList);

  const accountStores = [
    presence,
    dismissedInvites,
    presenceSharing,
    presenceOverride,
    threadSidebar,
    dmSpaces,
    spaceNotifications,
    mediaPreviewSettings,
    profileOverrides,
    supporter,
  ];

  $effect(() => {
    void core.accountRevision;
    if (core.status !== 'ready') return;

    // Restarting these wipes the room list, so a state they read must not rerun this effect.
    untrack(() => {
      void roomList.start().catch((error: unknown) => {
        console.warn('[sable rooms] room list unavailable', error);
      });
      void spaceSidebar.start(core);
      const userId = core.session?.user_id;
      notifications.start(core, (roomId, eventId) => {
        if (!userId) return;
        notificationRouter.open({ userId, roomId, eventId });
      });
      for (const store of accountStores) store.start(core);
    });
    return () => {
      roomList.stop();
      spaceSidebar.stop();
      notifications.stop();
      for (const store of accountStores) store.stop();
    };
  });

  const LEFT_CONVERSATIONS_SETTLE_MS = 2_000;

  $effect(() => {
    void roomList.rooms;
    if (!roomList.ready) return;
    const timer = setTimeout(() => {
      forgetLeftNativeConversations().catch((error: unknown) => {
        console.debug('[sable notifications] left conversations not forgotten', error);
      });
    }, LEFT_CONVERSATIONS_SETTLE_MS);
    return () => clearTimeout(timer);
  });

  $effect(() => {
    const accountId = core.session?.account_id;
    if (core.status !== 'ready' || !accountId || !roomList.ready) return;
    const room = roomList.byId(openRoomId);
    if (room?.state === 'joined' && room.room_kind !== 'space' && !room.is_tombstoned) {
      const section = page.url.pathname.startsWith('/home/')
        ? HOME_SECTION
        : (findRoomByPathId(roomList.rooms, page.params.spaceId)?.room_id ?? null);
      rememberLastRoom(accountId, room.room_id, section);
    }
  });

  $effect(() => {
    if (core.status !== 'ready' || !roomList.ready) return;
    notifications.retireRead(roomList.rooms, roomList.notificationsFor);
  });

  let active = $derived(windowActivity.active);

  $effect(() => {
    roomList.setPresentationActive(active);
  });

  $effect(() => {
    if (core.status !== 'ready') return;
    notifications.readRoom(active ? openRoomId : null);
  });

  trackAppShortcuts({
    core,
    roomList,
    callSession,
    openRoomSearch,
    appLayout,
    openRoomId: () => openRoomId,
  });
</script>

<svelte:document onclick={onClick} onauxclick={onClick} />

{#if core.status === 'ready'}
  {#key core.accountRevision}
    <a class="skip-link" href="#main-content">Skip to main content</a>
    <AppShell>
      {#if !previousAccountRoute}
        {@render children()}
      {/if}
    </AppShell>
    <MediaViewerHost />
    <CallOverlays {callSession} {roomList} calls={callAnswering} />
    {#if page.state.settings}
      {const settings = $derived(page.state.settings)}
      <LazyModule load={() => import('#lib/features/settings/SettingsPanel.svelte')}>
        {#snippet children({ default: SettingsPanel })}
          <SettingsPanel shallow section={settings.section} focus={settings.focus} />
        {/snippet}
      </LazyModule>
    {/if}
    <CommandPalette bind:open={paletteState.open} />
    <FindOrJoinDialog />
    <ShortcutsHelpDialog bind:open={shortcutsHelpState.open} />
    <ShareTargetSheet inbox={shareInbox} />
    <ToastRegion dismissLabel={i18n.t('common.dismiss')} />
    <InAppBanners />
    {#if preferences.showAlertZoo}
      <ZooAlertControls />
    {/if}
  {/key}
{:else}
  <AppStatus {core} animal={preferences.loadingAnimal || null} />
{/if}

<style>
  .skip-link {
    border: 0;
    clip-path: inset(50%);
    height: 1px;
    overflow: hidden;
    padding: 0;
    position: absolute;
    white-space: nowrap;
    width: 1px;
  }

  .skip-link:focus-visible {
    background: var(--bg-container);
    border: var(--border-width) solid var(--primary-main);
    border-radius: var(--radius);
    clip-path: none;
    color: var(--bg-on-container);
    height: auto;
    inset-inline-start: calc(var(--space-300) + var(--safe-inline-start));
    overflow: visible;
    padding: var(--space-300) var(--space-400);
    position: fixed;
    top: calc(var(--space-300) + var(--safe-top));
    width: auto;
    z-index: var(--layer-tooltip);
  }
</style>
