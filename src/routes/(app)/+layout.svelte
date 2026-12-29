<script lang="ts">
  import { mediaPreviewSettings } from '#lib/settings/media-previews.svelte.js';
  import LazyModule from '#lib/ui/LazyModule.svelte';
  import { onDestroy, onMount, type Snippet, untrack } from 'svelte';
  import { page } from '$app/state';
  import AppShell from '#lib/features/sidebar/AppShell.svelte';
  import SettingsPanel from '#lib/features/settings/SettingsPanel.svelte';
  import {
    defaultSettingsSection,
    followSettingsLink,
    showSettingsOver,
  } from '#lib/features/settings/settings-navigation.js';
  import { AppLayout } from '#lib/ui/app-layout.svelte.js';
  import { useCoreClient } from '#lib/core/context.js';
  import {
    findRoomByPathId,
    provideRoomList,
    RoomList,
    roomListOptions,
  } from '#lib/rooms/room-list.svelte.js';
  import { roomSectionPath } from '#lib/rooms/permalink.js';
  import { HOME_SECTION, rememberLastRoom, restoredRoomPath } from '#lib/rooms/last-room.js';
  import { provideSpaceSidebar, SpaceSidebar } from '#lib/spaces/sidebar-layout.svelte.js';
  import { OpenRoomSearch, provideOpenRoomSearch } from '#lib/features/room/room-panels.svelte.js';
  import { PersonaStore, providePersonaStore } from '#lib/personas/personas.svelte.js';
  import { Bookmarks, provideBookmarks } from '#lib/rooms/bookmarks.svelte.js';
  import {
    provideThreadSidebar,
    ThreadSidebar,
  } from '#lib/features/sidebar/thread-sidebar.svelte.js';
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
  import {
    backToRoomList,
    contextSearchPath,
    createRoomPath,
    revealRoomListOnBack,
    trackRouteFocus,
  } from '#lib/features/room/room-navigation.js';
  import { MESSAGE_SEARCH_FIELD_ID } from '#lib/features/search/message-search.svelte.js';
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
  import { afterOverlayPops } from '#lib/platform/overlay-back.svelte.js';
  import { resolve } from '$app/paths';
  import { i18n } from '#lib/i18n.js';
  import Button from '#lib/ui/primitives/Button.svelte';
  import Spinner from '#lib/ui/primitives/Spinner.svelte';
  import { clearDrafts } from '#lib/composer/composer-drafts.svelte.js';
  import { resetUrlPreviews } from '#lib/features/room/media/link-preview-cache.js';
  import { rememberAfterLogin } from '#lib/auth/after-login.js';
  import { hasPendingSetup } from '#lib/features/auth/setup/setup-record.js';
  import { readText, writeText } from '#lib/platform/local-json.js';
  import { runtimeConfig } from '#lib/config/runtime-config.js';
  import { forgetLeftNativeConversations } from '#lib/platform/native-notifications.js';
  import { followExternalLink } from '#lib/platform/external-links.js';
  import { windowActivity } from '#lib/platform/window-activity.js';
  import { watchNetworkConditions } from '#lib/platform/network-conditions.js';
  import { isNativeMobile } from '#lib/platform/os.js';
  import { setUnreadBadge } from '#lib/platform/badge.js';
  import { holdDisplayAwake } from '#lib/platform/display-awake.js';
  import { setShellMenu, watchShellActions } from '#lib/platform/shell-actions.js';
  import type { ShellAction, ShellMenuEntry } from '#lib/platform/shell-action-types.js';
  import { keepStorage, storageDegradation } from '#lib/platform/persistent-storage.js';
  import { electronBridge, type ScreenShareCandidate } from '#lib/platform/electron.js';
  import { type FaviconState, faviconState, setFavicon } from '#lib/ui/favicon.js';
  import { faviconUrl } from '#lib/deployment/brand.js';
  import idleFavicon from '#lib/assets/favicon.png';
  import unreadFavicon from '#lib/assets/res/svg/unread.svg';
  import highlightFavicon from '#lib/assets/res/svg/highlight.svg';
  import { setKeepScreenOn, startSystemBarSync } from '#lib/platform/system-bars.js';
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
  import IncomingCallDialog from '#lib/features/call/IncomingCallDialog.svelte';
  import {
    IncomingCalls,
    type IncomingCall,
    type SystemAnswer,
  } from '#lib/features/call/incoming-calls.svelte.js';
  import { CallSession, provideCallSession } from '#lib/features/call/call-session.svelte.js';
  import { redact } from '#lib/privacy/redact.js';
  import { streamerMode, watchCaptureApps } from '#lib/privacy/streamer-mode.svelte.js';
  import { SystemCalls } from '#lib/features/call/system-calls.svelte.js';
  import {
    effectiveVolume,
    screenVolumeKey,
  } from '#lib/features/call/participant-volumes.svelte.js';
  import CommandPalette from '#lib/ui/shortcuts/CommandPalette.svelte';
  import ToastRegion from '#lib/ui/ToastRegion.svelte';
  import InAppBanners from '#lib/features/notifications/InAppBanners.svelte';
  import { toasts } from '#lib/ui/toasts.svelte.js';
  import ShareTargetSheet from '#lib/features/share/ShareTargetSheet.svelte';
  import { ShareInbox } from '#lib/features/share/share-inbox.svelte.js';
  import ShortcutsHelpDialog from '#lib/ui/shortcuts/ShortcutsHelpDialog.svelte';
  import { cycleRegion, focusRegion } from '#lib/ui/shortcuts/focus-regions.js';
  import { registerGlobalShortcuts } from '#lib/ui/shortcuts/global-shortcuts.js';
  import { registerDesktopCallShortcuts } from '#lib/features/call/desktop-shortcuts.svelte.js';
  import { paletteState, shortcutsHelpState } from '#lib/ui/shortcuts/palette-state.svelte.js';
  import FindOrJoinDialog from '#lib/features/room/discovery/FindOrJoinDialog.svelte';
  import { unreadRoomAtOffset, unreadRoomsByPriority } from '#lib/ui/shortcuts/room-jump.js';
  import { markRoomsRead } from '#lib/features/sidebar/nav-rooms.js';
  import { hasUnread } from '#lib/rooms/unread.js';
  import { switchSpace } from '#lib/features/sidebar/rail-destinations.js';
  import { roomAtOffset, visibleRoomSection } from '#lib/features/sidebar/visible-rooms.svelte.js';
  import MediaViewerHost from '#lib/ui/media/MediaViewerHost.svelte';
  import ZooAlertControls from '#lib/features/sidebar/ZooAlertControls.svelte';
  import { trackCallSounds } from '#lib/features/call/call-sounds.svelte.js';
  import { trackNotificationPolicy } from '#lib/features/notifications/notification-policy.svelte.js';
  import { NotificationRouter } from '#lib/features/notifications/notification-router.svelte.js';
  import { trackPushRegistration } from '#lib/features/notifications/push-registration.svelte.js';
  import { trackPushRoomNames } from '#lib/features/notifications/push-room-names.svelte.js';
  import { trackSharedContent } from '#lib/features/share/shared-content.svelte.js';
  import { trackPresence } from '#lib/rooms/presence-publishing.svelte.js';
  import { trackSearchOptions } from '#lib/search/search-options.svelte.js';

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
  const bookmarks = new Bookmarks(core.rpc.account);
  provideBookmarks(bookmarks);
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
  onMount(() => registerDesktopCallShortcuts(callSession));
  onMount(syncDesktopNotificationSound);
  $effect(() => {
    streamerMode.setCallShare(
      callSession.transport.connection === 'connected' && callSession.transport.screenShareEnabled
    );
  });
  $effect(() => {
    if (preferences.streamerModeAuto) return watchCaptureApps();
  });
  $effect(() => {
    if (!callSession.active) return;
    setKeepScreenOn(true);
    const releaseDisplay = holdDisplayAwake();
    return () => {
      setKeepScreenOn(false);
      releaseDisplay();
    };
  });
  $effect(() => {
    void callSession.setPictureInPicture(callSession.pictureInPicture);
  });
  $effect(() => {
    const inputMode = preferences.callInputMode;
    untrack(() => callSession.setInputMode(inputMode));
  });
  $effect.pre(() => {
    const accountId = core.session?.account_id;
    if (accountId) selectSettingsAccount(accountId);
    else if (core.status === 'signed-out') selectSettingsAccount(null);
  });
  $effect(() => {
    void core.accountRevision;
    return () => void callSession.leave();
  });
  let screenSharePick = $state.raw<{
    sources: ScreenShareCandidate[];
    settle: (id: string | null) => void;
  } | null>(null);
  $effect(() =>
    electronBridge()?.onScreenSharePick(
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
    )
  );
  const systemCalls = new SystemCalls(callSession);
  systemCalls.track();
  const incomingCalls = new IncomingCalls(
    core,
    (answer) => void joinSystemAnswer(answer),
    (uuid) => {
      systemCalls.ended(uuid);
    }
  );

  async function joinSystemAnswer({ uuid, callId, roomId, hasVideo }: SystemAnswer): Promise<void> {
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- roomSectionPath() resolves the route itself
    void goto(roomSectionPath(roomList.rooms, roomId));
    await systemCalls.answer(uuid, callId, roomId, () =>
      callSession.switchTo(roomId, {
        microphone: !preferences.callMicrophoneMuted,
        camera: hasVideo,
      })
    );
  }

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

  let incoming = $derived(incomingCalls.calls.at(0) ?? null);
  let loadingAnimal = $derived(preferences.loadingAnimal || null);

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

  let incomingRoom = $derived(incoming ? roomList.byId(incoming.roomId) : undefined);

  $effect(() => {
    if (core.status !== 'ready') return;
    return incomingCalls.start();
  });

  async function acceptIncoming(call: IncomingCall): Promise<void> {
    incomingCalls.accept(call);
    void callSession.switchTo(call.roomId, {
      microphone: !preferences.callMicrophoneMuted,
      camera: call.hasVideo,
    });
    await afterOverlayPops();
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- roomSectionPath() resolves the route itself
    await goto(roomSectionPath(roomList.rooms, call.roomId));
  }

  function answerFromNotification(
    roomId: string,
    eventId: string | null,
    outcome: 'answer' | 'decline'
  ): void {
    const known = incomingCalls.calls.find((call) => call.notificationEventId === eventId);
    if (known) {
      if (outcome === 'answer') acceptIncoming(known);
      else void incomingCalls.decline(known);
      return;
    }
    if (outcome === 'decline') {
      if (eventId !== null) {
        void core.rpc.calls
          .decline({ room_id: roomId, notification_event_id: eventId })
          .catch((error: unknown) => {
            console.warn('[sable call] call not declined', error);
          });
      }
      return;
    }
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- roomSectionPath() resolves the route itself
    void goto(roomSectionPath(roomList.rooms, roomId));
    void callSession.switchTo(roomId, {
      microphone: !preferences.callMicrophoneMuted,
      camera: false,
    });
  }
  const notificationRouter = new NotificationRouter(core, roomList, answerFromNotification);

  const appLayout = new AppLayout();
  onNavigate((navigation) => tabTransition(navigation, !appLayout.current));

  let accountSwitching = $state(false);
  onMount(() => {
    void runtimeConfig().then((config) => {
      accountSwitching = !config.disableAccountSwitcher;
    });
  });

  function runShellAction(action: ShellAction): void {
    if (action.kind === 'search') {
      paletteState.open = true;
    } else if (action.kind === 'settings') {
      if (appLayout.current) showSettingsOver(defaultSettingsSection());
      else void goto(resolve('/(app)/settings'));
    } else if (accountSwitching && action.accountId !== core.session?.account_id) {
      core
        .switchAccount(action.accountId)
        .then(() => goto(resolve('/(app)/rooms')))
        .catch((cause: unknown) => {
          console.warn('[sable nav] switching account failed', cause);
          toasts.error(i18n.t('nav.switchAccountFailed'));
        });
    }
  }
  onMount(() => watchShellActions(runShellAction));
  $effect(() => {
    const entries: ShellMenuEntry[] = [
      { kind: 'settings', label: i18n.t('shortcuts.openSettings') },
      { kind: 'search', label: i18n.t('shortcuts.paletteTitle') },
    ];
    if (accountSwitching) {
      for (const account of core.accounts) {
        if (account.account_id === core.session?.account_id || entries.length >= 8) continue;
        entries.push({
          kind: 'account',
          accountId: account.account_id,
          label: i18n.t('nav.switchToAccount', { account: redact(account.user_id) }),
        });
      }
    }
    setShellMenu(entries);
  });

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

  const FAVICONS: Record<FaviconState, string> = {
    idle: faviconUrl() ?? idleFavicon,
    unread: unreadFavicon,
    highlight: highlightFavicon,
  };

  let countedRooms = $derived(
    roomList.rooms.filter((room) => room.state === 'joined' && room.room_kind !== 'space')
  );
  let unreadTotal = $derived(
    countedRooms.reduce((total, room) => total + roomList.notificationsFor(room).highlight, 0)
  );

  $effect(() => {
    void setUnreadBadge(roomList.appBadge);
  });

  function reapplyBadge(): void {
    if (document.visibilityState === 'visible') void setUnreadBadge(roomList.appBadge);
  }

  trackCallSounds(callSession, roomList);

  $effect(() => {
    const state = faviconState(
      countedRooms.some((room) => hasUnread(roomList.badgeUnreadFor(room))),
      unreadTotal > 0,
      preferences.faviconForMentionsOnly
    );
    setFavicon(FAVICONS[state]);
  });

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

  $effect(() => {
    if (core.status !== 'ready') return;
    void core.rpc.account
      .setReadReceipts({ public: preferences.sendReadReceipts })
      .catch((error: unknown) => {
        console.warn('[sable receipts] read receipt setting not applied', error);
      });
  });

  $effect(() => {
    if (core.status !== 'ready') return;
    void core.rpc.session
      .setAppInForeground({ foreground: documentVisible })
      .catch((error: unknown) => {
        console.debug('[sable activity] foreground not applied', error);
      });
  });

  $effect(() => {
    if (core.status !== 'ready' || isNativeMobile()) return;
    return watchNetworkConditions((conditions) => {
      void core.rpc.session.setNetworkConditions(conditions).catch((error: unknown) => {
        console.debug('[sable network] network conditions not applied', error);
      });
    });
  });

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
      presence.start(core);
      dismissedInvites.start(core);
      presenceSharing.start(core);
      presenceOverride.start(core);
      threadSidebar.start();
      dmSpaces.start(core);
      spaceNotifications.start(core);
      mediaPreviewSettings.start(core);
      profileOverrides.start(core);
      supporter.start(core);
    });
    return () => {
      roomList.stop();
      spaceSidebar.stop();
      notifications.stop();
      presence.stop();
      dismissedInvites.stop();
      presenceSharing.stop();
      presenceOverride.stop();
      threadSidebar.stop();
      dmSpaces.stop();
      spaceNotifications.stop();
      mediaPreviewSettings.stop();
      profileOverrides.stop();
      supporter.stop();
    };
  });

  $effect(() => {
    if (roomList.ready) spaceNotifications.apply(roomList);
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

  let documentVisible = $derived(windowActivity.visible);
  let active = $derived(windowActivity.active);

  $effect(() => {
    roomList.setPresentationActive(active);
  });

  $effect(() => {
    if (core.status !== 'ready') return;
    notifications.readRoom(active ? openRoomId : null);
  });

  const gotoWithComposerFocus = trackRouteFocus();

  function jumpToRoom(roomId: string): void {
    const path = restoredRoomPath(
      roomList.rooms,
      roomId,
      visibleRoomSection(),
      preferences.showHome,
      (spaceId) => roomList.section(spaceId)?.descendants ?? []
    );
    void gotoWithComposerFocus(path);
  }

  $effect(() => {
    return registerGlobalShortcuts(
      {
        'navigation.openRoomSearch': () => {
          paletteState.open = true;
        },
        'app.searchMessages': () => {
          if (openRoomSearch.run()) return;
          if (page.url.pathname.startsWith(resolve('search'))) {
            document.getElementById(MESSAGE_SEARCH_FIELD_ID)?.focus();
            return;
          }
          // eslint-disable-next-line svelte/no-navigation-without-resolve -- contextSearchPath() resolves the route itself
          void goto(contextSearchPath(roomList.rooms, page.params.roomId, page.params.spaceId));
        },
        'app.openBookmarks': () => {
          void goto(resolve('bookmarks'));
        },
        'app.createRoom': () => {
          const space = findRoomByPathId(roomList.rooms, page.params.spaceId) ?? null;
          void (
            space === null
              ? Promise.resolve(false)
              : core.rpc.members
                  .permissions({ room_id: space.room_id })
                  .then((permissions) => permissions.can_manage_children)
                  .catch(() => false)
          ).then((canAddChildren) => {
            // eslint-disable-next-line svelte/no-navigation-without-resolve -- createRoomPath() resolves the route itself
            void goto(createRoomPath(roomList.rooms, space, canAddChildren));
          });
        },
        'app.toggleStreamerMode': () => {
          streamerMode.toggle();
        },
        'app.showShortcuts': () => {
          shortcutsHelpState.open = true;
        },
        'call.toggleMute': (event) => {
          if (event.repeat || callSession.desktopShortcutStatus === 'portal') return;
          if (callSession.active && callSession.mediaReady) {
            void callSession.toggleMicrophone();
          }
        },
        'call.pushToTalk': {
          press: () => {
            void callSession.setTalking(true);
          },
          release: () => {
            void callSession.setTalking(false);
          },
        },
        'call.toggleDeafen': (event) => {
          if (event.repeat || callSession.desktopShortcutStatus === 'portal') return;
          if (callSession.active) callSession.setDeafened(!callSession.deafened);
        },
        'call.toggleCamera': () => {
          if (callSession.active && callSession.mediaReady) {
            void callSession.setCameraEnabled(!callSession.transport.cameraEnabled);
          }
        },
        'call.toggleScreenShare': () => {
          if (callSession.active && callSession.mediaReady && callSession.canScreenShare) {
            void callSession.toggleScreenShare();
          }
        },
        'call.hangUp': () => {
          if (callSession.active) void callSession.leave();
        },
        'app.openSettings': () => {
          if (appLayout.current) showSettingsOver(defaultSettingsSection());
          else void goto(resolve('/(app)/settings'));
        },
        'navigation.previousRoom': () => {
          const target = roomAtOffset(openRoomId, -1);
          if (target) jumpToRoom(target);
        },
        'navigation.nextRoom': () => {
          const target = roomAtOffset(openRoomId, 1);
          if (target) jumpToRoom(target);
        },
        'navigation.previousSpace': () => {
          switchSpace(-1);
        },
        'navigation.nextSpace': () => {
          switchSpace(1);
        },
        'room.markRead': () => {
          const room = roomList.byId(openRoomId);
          markRoomsRead([room], core.rpc.timeline);
        },
        'room.markAllRead': () => {
          markRoomsRead(roomList.rooms, core.rpc.timeline);
        },
        'room.close': () => {
          if (openRoomId) backToRoomList();
        },
        'navigation.nextUnread': () => {
          const unread = unreadRoomsByPriority(roomList.rooms, openRoomId, roomList.badgeUnreadFor);
          const target = unread[0];
          if (!target) return;
          jumpToRoom(target.room_id);
        },
        'navigation.cycleNextUnread': () => {
          const target = unreadRoomAtOffset(roomList.rooms, openRoomId, 1, roomList.badgeUnreadFor);
          if (target) jumpToRoom(target.room_id);
        },
        'navigation.focusComposer': () => {
          focusRegion('composer');
        },
        'navigation.focusTimeline': () => {
          focusRegion('timeline');
        },
        'navigation.focusRoomList': () => {
          focusRegion('rooms');
        },
        'navigation.focusSpaces': () => {
          focusRegion('spaces');
        },
        'navigation.nextRegion': () => {
          cycleRegion(1);
        },
        'navigation.previousRegion': () => {
          cycleRegion(-1);
        },
        'navigation.cyclePreviousUnread': () => {
          const target = unreadRoomAtOffset(
            roomList.rooms,
            openRoomId,
            -1,
            roomList.badgeUnreadFor
          );
          if (target) jumpToRoom(target.room_id);
        },
      },
      (shortcut) => shortcut.category !== 'call' || callSession.active
    );
  });

  /* "Always pay the one" is a reference to mtg, "We do what we must because we can" is a reference to portal, "Never show fear no matter the odds" & "It's time to change the world! are references to Deadlock, the rest should be mostly obvious, please note reference additions here */
  const phrases = [
    '(=^・ω・^=)',
    '90% bug free!',
    ':3',
    ':longfire:',
    '@Erwan please fix!',
    'Actually spec compliant.',
    'Alba gu bràth!',
    'All eyes on Congo!',
    'Always pay the one.',
    'At least 83% stable.',
    'Behold, sable!',
    'Black lives matter!',
    'Cofiwch Dryweryn',
    "Erwan's probably fixed it.",
    'Free Palestine!',
    'Is presence fixed yet?',
    "It's always state resets.",
    "It's time to change the world!",
    'May contain nuts!',
    'NP is not in P!',
    'Never show fear, no matter the odds!',
    "NixOS doesn't fix this",
    "Oh no! Our Sable! It's broken!",
    'OwO',
    'Plural Liberation!',
    'Reticulating splines.',
    'Rocket science degree not required.',
    'Slava Ukraini!',
    'Something unapawlegeticly furry.',
    'Tiocfaidh ár lá!',
    'Trans rights are human rights!',
    'Unable to decrypt splash text.',
    'UwU',
    'Viva Cuba libre!',
    'We can send invites!',
    'We do what we must because we can.',
    "We're not just a JSON debugger.",
    'Welcome to mtarix™',
    "You wouldn't download a ram stick.",
  ];

  const splashPhrase = phrases[Math.floor(Math.random() * phrases.length)];
</script>

<svelte:document onclick={onClick} onauxclick={onClick} onvisibilitychange={reapplyBadge} />

{#if core.status === 'ready'}
  {#key core.accountRevision}
    <a class="skip-link" href="#main-content">Skip to main content</a>
    <AppShell>
      {#if !previousAccountRoute}
        {@render children()}
      {/if}
    </AppShell>
    <MediaViewerHost />
    {#if preferences.callScreenPreview && callSession.active && callSession.views === 0 && callSession.rooms.length > 0}
      <LazyModule load={() => import('#lib/features/call/ScreenSharePreview.svelte')}>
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
      <LazyModule load={() => import('#lib/features/call/CallAudio.svelte')}>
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
      <LazyModule load={() => import('#lib/features/call/NativeCallAudio.svelte')}>
        {#snippet children({ default: NativeCallAudio })}
          <NativeCallAudio
            participants={callSession.transport.participants}
            deafened={callSession.deafened}
            volumeOf={callVolumeOf}
            setVolume={(identity, volume, screen) =>
              callSession.setParticipantVolume(identity, volume, screen)}
          />
        {/snippet}
      </LazyModule>
    {/if}
    {#if screenSharePick}
      {const pick = $derived(screenSharePick)}
      <LazyModule load={() => import('#lib/features/call/ScreenSharePickerDialog.svelte')}>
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
      <LazyModule load={() => import('#lib/features/call/CallSwitchDialog.svelte')}>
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
      <LazyModule load={() => import('#lib/features/call/ScreenShareAudioDialog.svelte')}>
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
      onAccept={acceptIncoming}
      onDecline={(call: IncomingCall) => void incomingCalls.decline(call)}
    />
    {#if page.state.settings}
      <SettingsPanel
        shallow
        section={page.state.settings.section}
        focus={page.state.settings.focus}
      />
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
{:else if core.status === 'error'}
  <main class="app-status" aria-labelledby="app-status-title">
    <div class="app-status-card" role="alert">
      <h1 id="app-status-title">{i18n.t('app.unableToStart')}</h1>
      <p>{i18n.t('app.startFailed')}</p>
      <Button onclick={() => void core.start()}>{i18n.t('common.tryAgain')}</Button>
    </div>
  </main>
{:else}
  <main class="app-status" aria-labelledby="app-status-title" aria-busy="true">
    <div class="app-status-card" role="status">
      <Spinner />
      <h1 id="app-status-title">
        {loadingAnimal
          ? i18n.t('app.pettingAnimal', { animal: loadingAnimal })
          : i18n.t('common.startingSable')}
      </h1>
      <small aria-hidden="true" id="app-splash-text">
        {splashPhrase}
      </small>
      {#if core.slowStart}
        <p>{i18n.t('app.startSlow')}</p>
        <Button onclick={() => void core.retryStart()}>{i18n.t('common.tryAgain')}</Button>
      {/if}
    </div>
  </main>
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

  .app-status {
    align-items: center;
    background: var(--surface-container);
    box-sizing: border-box;
    color: var(--surface-on-container);
    display: flex;
    justify-content: center;
    min-height: 100dvh;
    padding: var(--space-700) var(--space-600);
  }

  .app-status-card {
    align-items: center;
    background: var(--bg-container);
    border: var(--border-width) solid var(--bg-container-line);
    border-radius: var(--radius);
    box-shadow: var(--shadow-dialog);
    box-sizing: border-box;
    color: var(--bg-on-container);
    display: flex;
    flex-direction: column;
    gap: var(--space-400);
    max-width: 28rem;
    padding: var(--space-700);
    text-align: center;
    width: 100%;
  }

  .app-status-card h1,
  .app-status-card p {
    margin: 0;
  }

  .app-status-card h1 {
    font-size: var(--font-size-heading);
  }

  .app-status-card p {
    color: var(--surface-var-on-container);
    line-height: var(--line-height-body);
  }

  .app-status-card :global(.btn) {
    min-width: 8rem;
  }
</style>
