use sable_model::text::visible_name;

use std::collections::BTreeSet;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use crate::tasks::JoinHandleExt;
use futures_util::{StreamExt, pin_mut};
use matrix_sdk::deserialized_responses::TimelineEvent;
use matrix_sdk::event_cache::RedecryptorReport;
use matrix_sdk::executor::spawn;
use matrix_sdk::ruma::events::room::member::{MembershipState, OriginalSyncRoomMemberEvent};
use matrix_sdk::ruma::events::room::redaction::SyncRoomRedactionEvent;
use matrix_sdk::ruma::events::typing::SyncTypingEvent;
use matrix_sdk::ruma::events::{
    AnyGlobalAccountDataEvent, AnyRoomAccountDataEvent, AnyStrippedStateEvent, AnySyncTimelineEvent,
};
use matrix_sdk::ruma::push::Action;
use matrix_sdk::ruma::serde::Raw;
use matrix_sdk::ruma::{EventId, MilliSecondsSinceUnixEpoch, OwnedEventId, OwnedUserId, RoomId};
use matrix_sdk_common::serde_helpers::extract_thread_root;
use matrix_sdk_ui::room_list_service::RoomListLoadingState;
use matrix_sdk_ui::sync_service::State as SyncState;
use tracing::Instrument as _;
use web_time::Instant;

use crate::protocol::{CoreEvent, RpcCode, RpcError, SyncStatus, TaskKind};
use matrix_sdk_base::deserialized_responses::RawAnySyncOrStrippedTimelineEvent;
use matrix_sdk_base::sync::Notification;
use matrix_sdk_ui::notification_client::{NotificationClient, NotificationProcessSetup};

use crate::Core;
use crate::SignedIn;
use crate::notifications;
use crate::search::ignored_user_ids;
use crate::spaces::{self, SidebarSpacesEvent};
use crate::thread_sidebar_view::ThreadSidebarSignal;
use crate::timeline_overlay::BanRedaction;

type NotificationSender = tokio::sync::mpsc::UnboundedSender<(Notification, matrix_sdk::Room)>;
pub(crate) type NotificationRoute = Arc<parking_lot::Mutex<Option<NotificationSender>>>;

struct NotificationWorkerRoute {
    route: NotificationRoute,
    sender: NotificationSender,
}

impl Drop for NotificationWorkerRoute {
    fn drop(&mut self) {
        let mut route = self.route.lock();
        if route
            .as_ref()
            .is_some_and(|sender| sender.same_channel(&self.sender))
        {
            route.take();
        }
    }
}

fn redecrypted_notification(
    event: &TimelineEvent,
    actions: Vec<Action>,
    now: MilliSecondsSinceUnixEpoch,
) -> Option<Notification> {
    if event.kind.is_utd()
        || !notifications::notifies(&actions)
        || event
            .timestamp()
            .is_none_or(|sent| notifications::is_backfill(now, sent))
    {
        return None;
    }
    Some(Notification {
        event: RawAnySyncOrStrippedTimelineEvent::Sync(event.raw().clone()),
        actions,
    })
}

fn track_sending(
    core: &Arc<Core>,
    sending: &mut std::collections::HashMap<ruma::OwnedTransactionId, crate::ForegroundWork>,
    update: &matrix_sdk::send_queue::RoomSendQueueUpdate,
) {
    use matrix_sdk::send_queue::RoomSendQueueUpdate;

    match update {
        RoomSendQueueUpdate::NewLocalEvent(echo) => {
            sending.insert(echo.transaction_id.clone(), core.begin_foreground_work());
        }
        RoomSendQueueUpdate::RetryEvent { transaction_id } => {
            sending.insert(transaction_id.clone(), core.begin_foreground_work());
        }
        RoomSendQueueUpdate::SentEvent { transaction_id, .. }
        | RoomSendQueueUpdate::CancelledLocalEvent { transaction_id }
        | RoomSendQueueUpdate::SendError {
            transaction_id,
            is_recoverable: false,
            ..
        } => {
            sending.remove(transaction_id);
        }
        RoomSendQueueUpdate::SendError { .. }
        | RoomSendQueueUpdate::ReplacedLocalEvent { .. }
        | RoomSendQueueUpdate::MediaUpload { .. } => {}
    }
}

impl SignedIn {
    pub(crate) fn emit_sync_status(&self, state: SyncState) {
        if !matches!(state, SyncState::Running) {
            self.core().sync_fresh.store(false, Ordering::Relaxed);
        }
        self.emit_if_current(CoreEvent::SyncStatus(self.core().shown_sync_status(state)));
    }

    pub(crate) async fn emit_devices(&self, client: &matrix_sdk::Client) {
        self.emit_if_current(CoreEvent::DevicesChanged {
            devices: crate::verification::own_devices(client).await,
        });
    }

    pub(crate) fn set_sync_fresh(&self, fresh: bool) {
        if self.core().sync_fresh.swap(fresh, Ordering::Relaxed) != fresh {
            self.emit_sync_status(self.sync_service().state().get());
        }
    }

    /// Listed only while the sync runs, so an offline or paused start is left to the sync
    /// status. The room list keeps growing in the background on every start, so the task ends
    /// once it has rooms to show rather than once all of them are in.
    pub(crate) fn track_first_sync(
        &self,
        sync_service: &Arc<matrix_sdk_ui::sync_service::SyncService>,
    ) {
        let session = self.clone();
        let room_list_service = sync_service.room_list_service();
        let mut sync_states = sync_service.state();
        self.track_session_task(
            spawn(async move {
                let all_rooms = match room_list_service.all_rooms().await {
                    Ok(all_rooms) => all_rooms,
                    Err(error) => {
                        tracing::warn!(?error, "room list loading state unavailable");
                        return;
                    }
                };
                let mut loading = all_rooms.loading_state();
                let loaded = |state: &RoomListLoadingState| {
                    matches!(state, RoomListLoadingState::Loaded { .. })
                };
                let running = |state: &SyncState| matches!(state, SyncState::Running);
                while !loaded(&loading.get()) {
                    while !running(&sync_states.get()) {
                        if sync_states.next().await.is_none() {
                            return;
                        }
                    }
                    let attempt = async {
                        tokio::select! {
                            () = first_match(&mut loading, loaded) => {}
                            () = first_match(&mut sync_states, |state| !running(state)) => {}
                        }
                        Ok::<_, RpcError>(())
                    };
                    let _ = session
                        .task_list()
                        .track(TaskKind::FirstSync, attempt)
                        .await;
                }
            })
            .abort_on_drop(),
        );
    }

    /// Restarts a stalled sync with backoff and reports each state change.
    pub(crate) fn watch_sync_state(
        &self,
        sync_service: &Arc<matrix_sdk_ui::sync_service::SyncService>,
    ) {
        let client = self.client();
        let session = self.clone();
        let mut states = sync_service.state();
        let restarted = sync_service.clone();
        let support_client = client.clone();
        // `Subscriber::next` yields only on *change*, so emit the first by hand.
        session.emit_sync_status(states.get());
        self.track_session_task(
            spawn(async move {
                let mut failures = 0u32;
                let mut running_since = None::<Instant>;
                let rules_cleaned = Arc::new(AtomicBool::new(false));
                let mut after_running = None;
                loop {
                    // The SDK's offline mode already polls the server and resumes by itself; only
                    // an OS-reported outage, which blocks every restart, needs this probe.
                    let next = if matches!(states.get(), SyncState::Offline)
                        && !session.core().activity.network_available()
                    {
                        matrix_sdk::timeout::timeout(states.next(), OFFLINE_RECHECK).await
                    } else {
                        Ok(states.next().await)
                    };
                    let Ok(next) = next else {
                        if server_reachable(&support_client).await {
                            session.core().retry_sync(&restarted).await;
                        }
                        continue;
                    };
                    let Some(state) = next else {
                        break;
                    };
                    if session.core().sync_paused() {
                        continue;
                    }
                    let idle = matches!(state, SyncState::Idle);
                    let failed = matches!(state, SyncState::Error(_) | SyncState::Terminated);
                    let running = matches!(state, SyncState::Running);
                    let steady = if running {
                        running_since.get_or_insert_with(Instant::now);
                        false
                    } else {
                        running_since
                            .take()
                            .is_some_and(|since| since.elapsed() >= SYNC_BACKOFF_RESET)
                    };
                    session.emit_sync_status(state);
                    if running {
                        let session = session.clone();
                        let rules_cleaned = rules_cleaned.clone();
                        after_running = Some(
                            spawn(
                                async move {
                                    session.after_sync_running(&rules_cleaned).await;
                                }
                                .instrument(tracing::info_span!(
                                    target: "sable_core::tasks",
                                    "sync.running"
                                )),
                            )
                            .abort_on_drop(),
                        );
                    }

                    if !session.core().sync_allowed() {
                        continue;
                    }
                    if idle {
                        session.core().resume_sync(&restarted).await;
                    } else if failed {
                        after_running.take();
                        if session.detect_account_lock().await {
                            continue;
                        }
                        if matches!(
                            session.core().require_sliding_sync(&support_client).await,
                            Err(RpcError {
                                code: RpcCode::SlidingSyncUnsupported,
                                ..
                            })
                        ) {
                            restarted.stop().await;
                            session.emit_if_current(CoreEvent::SyncStatus(SyncStatus::Error {
                                message: "This homeserver does not support Sliding Sync."
                                    .to_owned(),
                            }));
                            return;
                        }
                        if steady {
                            failures = 0;
                        }
                        retry_backoff(failures).await;
                        failures = failures.saturating_add(1);
                        session.core().resume_sync(&restarted).await;
                    }
                }
            })
            .abort_on_drop(),
        );
    }

    pub(crate) fn watch_account_data(&self) {
        self.on_event({
            let core = self.clone();
            move |event: AnyGlobalAccountDataEvent, client: matrix_sdk::Client| {
                let core = core.clone();
                async move {
                    if core.is_current() {
                        let event_type = event.event_type().to_string();
                        crate::dehydrated_device::on_account_data(&client, &event).await;
                        core.remember_account_data_type(event_type.clone()).await;
                        if crate::personas::is_persona_event(&event_type) {
                            core.core().emit(CoreEvent::PersonasChanged);
                        }
                        if event_type == crate::account_documents::THREAD_SIDEBAR_EVENT {
                            core.signal_thread_sidebar(ThreadSidebarSignal::Document);
                        }
                        core.core()
                            .emit(CoreEvent::AccountDataChanged { event_type });
                    }
                }
            }
        });

        self.on_event({
            let core = self.clone();
            move |raw: Raw<AnyRoomAccountDataEvent>| {
                let core = core.clone();
                async move {
                    if core.is_current()
                        && raw.get_field::<String>("type").ok().flatten().as_deref()
                            == Some(crate::personas::CATALOG_V3)
                    {
                        core.core().emit(CoreEvent::PersonasChanged);
                    }
                }
            }
        });
    }

    pub(crate) fn watch_send_queue(&self) {
        use matrix_sdk::send_queue::RoomSendQueueUpdate;
        use tokio::sync::broadcast::error::RecvError;

        self.watch_upload_progress();
        let client = self.client();
        let queue = client.send_queue();
        let mut errors = queue.subscribe_errors();
        let mut updates = queue.subscribe();
        let core = self.clone();

        self.track_session_task(
            spawn(async move {
                let mut failures = 0u32;
                let mut sending = std::collections::HashMap::new();
                loop {
                    let recoverable = tokio::select! {
                        update = updates.recv() => match update {
                            Ok(update) => {
                                track_sending(core.core(), &mut sending, &update.update);
                                if matches!(update.update, RoomSendQueueUpdate::SentEvent { .. }) {
                                    failures = 0;
                                }
                                continue;
                            }
                            Err(RecvError::Lagged(_)) => {
                                sending.clear();
                                continue;
                            }
                            Err(RecvError::Closed) => break,
                        },
                        error = errors.recv() => match error {
                            Ok(error) => {
                                if matches!(&*error.error, matrix_sdk::Error::Http(http)
                                    if matches!(**http, matrix_sdk::HttpError::Reqwest(_)))
                                {
                                    core.set_sync_fresh(false);
                                }
                                error.is_recoverable
                            }
                            Err(RecvError::Lagged(_)) => true,
                            Err(RecvError::Closed) => break,
                        },
                    };

                    if !recoverable {
                        continue;
                    }

                    while errors.try_recv().is_ok() {}

                    failures = failures.saturating_add(1);
                    retry_backoff(failures).await;
                    // Unlocking re-enables the queue itself; a paused sync retries once it resumes.
                    core.core().wait_until_sync_resumes().await;
                    if !core.core().activity.account_locked() {
                        if failures == 1 {
                            sending.values().for_each(crate::ForegroundWork::renew);
                        }
                        queue.set_enabled(true).await;
                    }
                }
            })
            .abort_on_drop(),
        );
    }

    pub(crate) async fn watch_notifications(&self) {
        let client = self.client();
        let (sender, mut pending) = tokio::sync::mpsc::unbounded_channel();
        let account_id = &self.session().account_id;
        // Runs in the session start's job, so no other registration races this one.
        let route = if let Some(route) = self.core().clients.route(account_id) {
            route
        } else {
            let route = register_notification_route(client).await;
            self.core().clients.keep_route(account_id, route)
        };
        *route.lock() = Some(sender.clone());
        let redecrypted = sender.clone();
        let route_guard = NotificationWorkerRoute { route, sender };
        self.watch_redecrypted_notifications(redecrypted);

        let core = self.clone();
        let client = client.clone();
        self.track_session_task(
            spawn(async move {
                let _route_guard = route_guard;
                let Some(mut notifier) = ForegroundNotifier::new(core, client).await else {
                    return;
                };
                while let Some((notification, room)) = pending.recv().await {
                    notifier.handle(notification, &room).await;
                }
            })
            .abort_on_drop(),
        );
    }

    fn watch_redecrypted_notifications(&self, notifications: NotificationSender) {
        let client = self.client();
        let Some(event_cache) = client.event_cache() else {
            return;
        };
        let mut reports = event_cache.subscribe_to_decryption_reports();
        let core = self.clone();
        let client = client.clone();
        self.track_session_task(
            spawn(async move {
                while let Some(report) = reports.next().await {
                    let Ok(RedecryptorReport::ResolvedUtds { room_id, events }) = report else {
                        continue;
                    };
                    let Some(room) = client.get_room(&room_id) else {
                        continue;
                    };
                    let Some(event_cache) = client.event_cache() else {
                        return;
                    };
                    let Ok((cache, _drop_handles)) = event_cache.room(&room_id).await else {
                        continue;
                    };
                    for event_id in events {
                        let Ok(Some(event)) = cache.find_event(&event_id).await else {
                            continue;
                        };
                        let actions = match event.push_actions() {
                            Some(actions) => actions.to_vec(),
                            None => room
                                .event_push_actions(event.raw())
                                .await
                                .ok()
                                .flatten()
                                .unwrap_or_default(),
                        };
                        let actions =
                            crate::push_rules::related_actions(&room, event.raw(), actions).await;
                        core.refresh_undecryptable_inbox_entry(&room, &event, &actions)
                            .await;
                        if let Some(notification) = redecrypted_notification(
                            &event,
                            actions,
                            MilliSecondsSinceUnixEpoch::now(),
                        ) && notifications.send((notification, room.clone())).is_err()
                        {
                            return;
                        }
                    }
                }
            })
            .abort_on_drop(),
        );
    }

    pub(crate) fn watch_notification_settings(&self) {
        let core = self.clone();
        self.track_session_task(
            spawn(async move {
                let Ok(rules) = core.push_rules().await else {
                    return;
                };
                let mut changes = rules.subscribe();
                while let Ok(()) | Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) =
                    changes.recv().await
                {
                    core.emit_if_current(CoreEvent::NotificationSettingsChanged);
                }
            })
            .abort_on_drop(),
        );
    }

    pub(crate) fn watch_room_keys(&self) {
        let client = self.client();
        let core = self.clone();
        let client = client.clone();
        self.track_session_task(
            spawn(async move {
                // The stream ends when the SDK rebuilds its crypto machine, which it does after
                // another process wrote to the crypto store.
                while let Some(keys) = client.encryption().room_keys_received_stream().await {
                    pin_mut!(keys);
                    while let Some(received) = keys.next().await {
                        match received {
                            Ok(keys) => {
                                let rooms: BTreeSet<&RoomId> =
                                    keys.iter().map(|key| &*key.room_id).collect();
                                for room in rooms {
                                    core.refresh_encrypted_replies(Some(room), |session| {
                                        keys.iter().any(|key| {
                                            &*key.room_id == room && key.session_id == session
                                        })
                                    })
                                    .await;
                                }
                            }
                            Err(_) => core.refresh_encrypted_replies(None, |_| true).await,
                        }
                    }
                    core.refresh_encrypted_replies(None, |_| true).await;
                }
            })
            .abort_on_drop(),
        );
    }

    /// `Encryption::devices_stream` owns the crypto machine it came from. A machine the SDK
    /// replaced then never closes its room key stream, so the redecryptor keeps listening to it
    /// and events stay undecryptable after their key arrives.
    async fn identity_changes(&self) -> Option<impl futures_util::Stream<Item = ()> + use<>> {
        let base = self.base_client().await.ok()?;
        let machine = base.olm_machine().await;
        Some(
            machine
                .as_ref()?
                .store()
                .identities_stream_raw()
                .map(|_| ()),
        )
    }

    /// Re-read the full status when verification, recovery, or backup changes.
    pub(crate) fn watch_encryption(&self) {
        let client = self.client();
        let mut verification = client.encryption().verification_state();
        let recovery = client.encryption().recovery().state_stream();
        let backups = client.encryption().backups().state_stream();

        let core = self.clone();
        let watched = client.clone();
        self.track_session_task(
            spawn(async move {
                core.emit_if_current(CoreEvent::EncryptionStatus {
                    status: crate::verification::encryption_status(&watched).await,
                });
            })
            .abort_on_drop(),
        );

        let core = self.clone();
        let watched = client.clone();
        self.track_session_task(
            spawn(async move {
                while verification.next().await.is_some() {
                    core.emit_if_current(CoreEvent::EncryptionStatus {
                        status: crate::verification::encryption_status(&watched).await,
                    });
                }
            })
            .abort_on_drop(),
        );

        let core = self.clone();
        let watched = client.clone();
        self.track_session_task(
            spawn(async move {
                pin_mut!(recovery);
                while recovery.next().await.is_some() {
                    core.emit_if_current(CoreEvent::EncryptionStatus {
                        status: crate::verification::encryption_status(&watched).await,
                    });
                }
            })
            .abort_on_drop(),
        );

        let core = self.clone();
        let watched = client.clone();
        self.track_session_task(
            spawn(async move {
                pin_mut!(backups);
                while backups.next().await.is_some() {
                    core.emit_if_current(CoreEvent::EncryptionStatus {
                        status: crate::verification::encryption_status(&watched).await,
                    });
                }
            })
            .abort_on_drop(),
        );
    }

    pub(crate) fn watch_devices(&self) {
        let client = self.client();
        let core = self.clone();
        let watched = client.clone();
        self.track_session_task(
            spawn(async move {
                let mut known = None;
                while let Some(updates) = core.identity_changes().await {
                    pin_mut!(updates);
                    loop {
                        let devices = crate::verification::local_own_devices(&watched).await;
                        if known.as_ref().is_some_and(|known| *known != devices) {
                            core.emit_if_current(CoreEvent::EncryptionStatus {
                                status: crate::verification::encryption_status(&watched).await,
                            });
                            core.emit_if_current(CoreEvent::DevicesChanged {
                                devices: devices.clone(),
                            });
                        }
                        known = Some(devices);
                        if updates.next().await.is_none() {
                            break;
                        }
                    }
                }
            })
            .abort_on_drop(),
        );
    }

    pub(crate) fn watch_joined_invites(&self) {
        let client = self.client();
        self.track_session_task(
            spawn(crate::rooms::reconcile_joined_invites(client.clone())).abort_on_drop(),
        );
        self.track_session_task(
            spawn(crate::rooms::poll_memberships(self.clone(), client.clone())).abort_on_drop(),
        );
    }

    pub(crate) fn watch_profile_changes(&self) {
        self.on_event({
            let core = self.clone();
            move |event: OriginalSyncRoomMemberEvent, room: matrix_sdk::Room| {
                let core = core.clone();
                async move {
                    let Some(previous) = event.prev_content() else {
                        return;
                    };
                    if previous.membership == MembershipState::Join
                        && event.content.displayname == previous.displayname
                        && event.content.avatar_url == previous.avatar_url
                    {
                        return;
                    }
                    core.emit_profile_changed(&room, &event);
                }
            }
        });

        self.on_event({
            let core = self.clone();
            move |event: OriginalSyncRoomMemberEvent, room: matrix_sdk::Room| {
                let core = core.clone();
                async move {
                    // Sliding sync reads state from `required_state` only, so a member event
                    // in the timeline leaves the stored member list stale.
                    let stored = room
                        .get_member_no_sync(&event.state_key)
                        .await
                        .ok()
                        .flatten()
                        .and_then(|member| member.event().origin_server_ts());
                    if stored.is_none_or(|stored| stored < event.origin_server_ts) {
                        room.mark_members_missing();
                        core.forget_members_loaded(room.room_id());
                    }
                    let power_levels = room.power_levels().await.ok();
                    let service = room.service_members().is_some_and(|members| {
                        members.iter().any(|id| id == event.state_key.as_str())
                    });
                    let member = crate::view::member_event_view(
                        &event,
                        power_levels.as_ref(),
                        service,
                        &core.core().nicknames(),
                    );
                    core.signal_members(crate::member_view::MemberSignal::Member {
                        room_id: room.room_id().to_owned(),
                        member: member.clone(),
                    });
                    core.emit_if_current(CoreEvent::MembersChanged {
                        room_id: room.room_id().to_owned(),
                        member,
                    });
                }
            }
        });

        self.on_event({
            let core = self.clone();
            move |raw: Raw<AnySyncTimelineEvent>, room: matrix_sdk::Room| {
                let core = core.clone();
                async move {
                    if raw.get_field::<String>("type").ok().flatten().as_deref()
                        != Some("m.room.member")
                    {
                        return;
                    }
                    let Ok(event) = raw.deserialize_as_unchecked::<OriginalSyncRoomMemberEvent>()
                    else {
                        return;
                    };
                    if event.prev_content().is_none() {
                        core.emit_profile_changed(&room, &event);
                    }
                    let power_levels = room.power_levels().await.ok();
                    let ban = power_levels.as_ref().and_then(|power_levels| {
                        BanRedaction::from_membership(
                            &event.sender,
                            &event.state_key,
                            &event.content,
                            power_levels,
                            event.origin_server_ts.0.into(),
                        )
                    });
                    core.overlay_ban_redaction(
                        room.room_id(),
                        &event.state_key,
                        ban.as_ref(),
                        power_levels.as_ref(),
                    );
                }
            }
        });
    }

    fn emit_profile_changed(&self, room: &matrix_sdk::Room, event: &OriginalSyncRoomMemberEvent) {
        if event.content.membership != MembershipState::Join {
            return;
        }
        let Ok(user_id) = OwnedUserId::try_from(event.state_key.as_str()) else {
            return;
        };
        let display_name = event.content.displayname.clone().and_then(visible_name);
        let avatar_url = event.content.avatar_url.as_ref().map(ToString::to_string);
        self.overlay_profile(
            room.room_id(),
            &user_id,
            display_name.as_deref(),
            avatar_url.as_deref(),
        );
        self.emit_if_current(CoreEvent::ProfileChanged {
            room_id: room.room_id().to_owned(),
            user_id,
            display_name,
            avatar_url,
        });
    }

    pub(crate) fn watch_space_sidebar(&self) {
        self.on_event({
            let core = self.clone();
            move |event: SidebarSpacesEvent| {
                let core = core.clone();

                async move {
                    core.emit_if_current(CoreEvent::SpaceSidebarChanged {
                        items: spaces::items(&event.content),
                    });
                }
            }
        });
    }

    pub(crate) fn watch_thread_replies(&self) {
        self.on_event({
            let core = self.clone();
            move |raw: Raw<AnySyncTimelineEvent>, room: matrix_sdk::Room| {
                let core = core.clone();
                async move {
                    let Some(root_id) = extract_thread_root(&raw) else {
                        return;
                    };
                    let (Ok(Some(sender)), Ok(Some(timestamp))) = (
                        raw.get_field::<OwnedUserId>("sender"),
                        raw.get_field::<MilliSecondsSinceUnixEpoch>("origin_server_ts"),
                    ) else {
                        return;
                    };
                    core.signal_thread_sidebar(ThreadSidebarSignal::Reply {
                        room_id: room.room_id().to_owned(),
                        root_id: root_id.clone(),
                        sender: sender.clone(),
                        timestamp: timestamp.0.into(),
                    });
                    core.emit_if_current(CoreEvent::ThreadReply {
                        room_id: room.room_id().to_owned(),
                        root_id,
                        sender,
                        timestamp: timestamp.0.into(),
                    });
                }
            }
        });
    }

    pub(crate) fn watch_timeline_gaps(&self) {
        let core = self.clone();
        let mut updates = self.client().subscribe_to_all_room_updates();
        self.track_session_task(
            spawn(async move {
                use tokio::sync::broadcast::error::RecvError;
                loop {
                    let gaps = match updates.recv().await {
                        Ok(updates) => updates
                            .joined
                            .into_iter()
                            .filter(|(_, update)| update.timeline.limited)
                            .map(|(room_id, _)| Some(room_id))
                            .collect(),
                        Err(RecvError::Lagged(_)) => vec![None],
                        Err(RecvError::Closed) => break,
                    };
                    for room_id in gaps {
                        core.signal_thread_sidebar(ThreadSidebarSignal::Gap {
                            room_id: room_id.clone(),
                        });
                        core.emit_if_current(CoreEvent::TimelineGap { room_id });
                    }
                }
            })
            .abort_on_drop(),
        );
    }

    /// The SDK drops a redaction's reason from an item it redacts live, so the reason is
    /// read off the redaction event and laid over the open timelines.
    pub(crate) fn watch_redactions(&self) {
        self.on_event({
            let core = self.clone();
            move |event: SyncRoomRedactionEvent, room: matrix_sdk::Room| {
                let core = core.clone();
                async move {
                    let SyncRoomRedactionEvent::Original(event) = event else {
                        return;
                    };
                    let rules = room.clone_info().room_version_rules_or_default();
                    let redacted = event.redacts(&rules.redaction);
                    core.overlay_scrubbed_redaction(room.room_id(), redacted);
                    let Some(reason) = event
                        .content
                        .reason
                        .as_deref()
                        .filter(|reason| !reason.trim().is_empty())
                    else {
                        return;
                    };
                    let redaction = crate::timeline_overlay::LiveRedaction {
                        id: event.event_id.clone(),
                        sender: event.sender.clone(),
                        reason: reason.to_owned(),
                    };
                    core.overlay_redaction(room.room_id(), redacted, &redaction);
                }
            }
        });
    }

    /// Ordinary sync events: one handler covers every room, including ones the UI has shut.
    pub(crate) fn watch_ephemeral(&self) {
        let client = self.client();
        let own_user_id = client.user_id().map(ToOwned::to_owned);

        self.on_event({
            let core = self.clone();
            move |event: SyncTypingEvent, room: matrix_sdk::Room| {
                let core = core.clone();
                let own_user_id = own_user_id.clone();

                async move {
                    let ignored = ignored_user_ids(&room.client()).await;
                    // Unlike `Room::subscribe_to_typing_notifications`, a raw handler does not filter our own user.
                    let user_ids = event
                        .content
                        .user_ids
                        .into_iter()
                        .filter(|id| Some(id) != own_user_id.as_ref() && !ignored.contains(id))
                        .collect();

                    core.emit_if_current(CoreEvent::Typing {
                        room_id: room.room_id().to_owned(),
                        user_ids,
                    });
                }
            }
        });
    }
}

/// Never resolves once the subscriber ends, so a closed stream cannot read as a match.
async fn first_match<T>(
    stream: &mut (impl futures_util::Stream<Item = T> + Unpin),
    matches: impl Fn(&T) -> bool,
) {
    while let Some(value) = stream.next().await {
        if matches(&value) {
            return;
        }
    }
    std::future::pending::<()>().await;
}

pub(crate) fn sync_status(state: SyncState) -> SyncStatus {
    match state {
        SyncState::Offline => SyncStatus::Offline,
        SyncState::Idle | SyncState::Terminated => SyncStatus::Syncing,
        SyncState::Running => SyncStatus::Live,
        SyncState::Error(error) => SyncStatus::Error {
            message: error.to_string(),
        },
    }
}

const SYNC_BACKOFF_RESET: std::time::Duration = std::time::Duration::from_secs(30);

pub(crate) const OFFLINE_RECHECK: std::time::Duration = std::time::Duration::from_secs(10);

pub(crate) async fn server_reachable(client: &matrix_sdk::Client) -> bool {
    matches!(
        matrix_sdk::timeout::timeout(client.fetch_server_versions(None), OFFLINE_RECHECK).await,
        Ok(Ok(_))
    )
}

pub(crate) async fn retry_backoff(failures: u32) {
    matrix_sdk::sleep::sleep(std::time::Duration::from_secs(
        2u64.saturating_pow(failures.min(5)),
    ))
    .await;
}

/// Backfill is rejected before this check, so ids older than the backfill
/// window can never repeat and are dropped.
async fn register_notification_route(client: &matrix_sdk::Client) -> NotificationRoute {
    // `Room` is not `Send` on wasm, whose runtime is single-threaded; the
    // alias stays `Arc` because the native target shares it across threads.
    #[cfg_attr(
        target_family = "wasm",
        expect(
            clippy::arc_with_non_send_sync,
            reason = "the WASM core is single-threaded"
        )
    )]
    let route: NotificationRoute = Arc::new(parking_lot::Mutex::new(None));
    let handler_route = route.clone();
    client
        .register_notification_handler(move |notification, room, _| {
            if let Some(sender) = handler_route.lock().as_ref() {
                let _ = sender.send((notification, room));
            }
            async {}
        })
        .await;
    route
}

/// Turns live sync notifications into in-app alerts, once per event or invite.
struct ForegroundNotifier {
    core: SignedIn,
    client: matrix_sdk::Client,
    notifications: NotificationClient,
    alerted_invites: std::collections::HashSet<ruma::OwnedRoomId>,
    alerted_events: std::collections::HashMap<OwnedEventId, MilliSecondsSinceUnixEpoch>,
}

impl ForegroundNotifier {
    async fn new(core: SignedIn, client: matrix_sdk::Client) -> Option<Self> {
        let sync_service = core.sync_service();
        let setup = NotificationProcessSetup::SingleProcess { sync_service };
        let notifications = NotificationClient::new(client.clone(), setup).await.ok()?;
        let alerted_invites = client
            .invited_rooms()
            .into_iter()
            .map(|room| room.room_id().to_owned())
            .collect();
        Some(Self {
            core,
            client,
            notifications,
            alerted_invites,
            alerted_events: std::collections::HashMap::new(),
        })
    }

    async fn handle(&mut self, notification: Notification, room: &matrix_sdk::Room) {
        let Notification { event, actions } = notification;
        let actions = match &event {
            RawAnySyncOrStrippedTimelineEvent::Sync(raw) => {
                crate::push_rules::related_actions(room, raw, actions).await
            }
            RawAnySyncOrStrippedTimelineEvent::Stripped(_) => actions,
        };
        let every_encrypted = self.core.every_encrypted_event_pushed().await;
        if let RawAnySyncOrStrippedTimelineEvent::Sync(raw) = &event
            && !(every_encrypted && notifications::raw_is_encrypted(raw))
        {
            self.core.record_live_inbox(room, raw, &actions).await;
        }
        if !notifications::notifies(&actions) || self.core.is_read_room(room.room_id()) {
            return;
        }
        let (notification, sent) = match event {
            RawAnySyncOrStrippedTimelineEvent::Sync(raw) => {
                let Some((event_id, sent)) = self.alertable_event(&raw, room).await else {
                    return;
                };
                let notification = notifications::foreground_notification(
                    &self.notifications,
                    room,
                    &event_id,
                    every_encrypted,
                    &self.core.core().nicknames(),
                )
                .await;
                (notification, Some(sent))
            }
            RawAnySyncOrStrippedTimelineEvent::Stripped(raw) => {
                let Ok(AnyStrippedStateEvent::RoomMember(event)) = raw.deserialize() else {
                    return;
                };
                if event.state_key != room.own_user_id()
                    || event.content.membership != MembershipState::Invite
                    || !self.alerted_invites.insert(room.room_id().to_owned())
                {
                    return;
                }
                let mut notification = notifications::invite_notification(room, &actions).await;
                if let Some(notification) = notification.as_mut() {
                    self.core
                        .core()
                        .nicknames()
                        .apply_notification(notification);
                }
                (notification, None)
            }
        };
        let read = match sent {
            Some(sent) => notifications::is_read(room, sent).await,
            None => false,
        };
        if let Some(notification) = notification
            && !self.core.is_read_room(room.room_id())
            && !read
        {
            self.core
                .emit_if_current(CoreEvent::Notification { notification });
        }
    }

    /// The event id and send time of a timeline event that should alert, if any.
    async fn alertable_event(
        &mut self,
        raw: &Raw<AnySyncTimelineEvent>,
        room: &matrix_sdk::Room,
    ) -> Option<(OwnedEventId, MilliSecondsSinceUnixEpoch)> {
        if crate::calls::is_call_event_type(raw) || crate::calls::is_call_membership_event_type(raw)
        {
            return None;
        }
        let event = raw.deserialize().ok()?;
        let now = MilliSecondsSinceUnixEpoch::now();
        if !notifications::is_alertable_kind(&event)
            || Some(event.sender()) == self.client.user_id()
            || notifications::is_backfill(now, event.origin_server_ts())
            || notifications::is_read(room, event.origin_server_ts()).await
            || !first_alert(
                &mut self.alerted_events,
                now,
                event.event_id(),
                event.origin_server_ts(),
            )
        {
            return None;
        }
        Some((event.event_id().to_owned(), event.origin_server_ts()))
    }
}

fn first_alert(
    alerted: &mut std::collections::HashMap<OwnedEventId, MilliSecondsSinceUnixEpoch>,
    now: MilliSecondsSinceUnixEpoch,
    event_id: &EventId,
    sent: MilliSecondsSinceUnixEpoch,
) -> bool {
    alerted.retain(|_, sent| !notifications::is_backfill(now, *sent));
    alerted.insert(event_id.to_owned(), sent).is_none()
}

impl Core {
    /// A sync that is only waiting for a network would otherwise read as starting.
    pub(crate) fn shown_sync_status(&self, state: SyncState) -> SyncStatus {
        if matches!(state, SyncState::Idle)
            && !self.sync_paused()
            && !self.activity.network_available()
        {
            return SyncStatus::Offline;
        }
        if matches!(state, SyncState::Running) && !self.sync_fresh.load(Ordering::Relaxed) {
            return SyncStatus::Syncing;
        }
        sync_status(state)
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;
    use std::time::Duration;

    use web_time::Instant;

    use matrix_sdk::deserialized_responses::{
        TimelineEvent, UnableToDecryptInfo, UnableToDecryptReason,
    };
    use matrix_sdk::ruma::MilliSecondsSinceUnixEpoch;
    use matrix_sdk::ruma::push::Action;
    use matrix_sdk::ruma::serde::Raw;
    use matrix_sdk::ruma::{room_id, user_id};
    use matrix_sdk::test_utils::mocks::MatrixMockServer;
    use matrix_sdk_test::{JoinedRoomBuilder, event_factory::EventFactory};
    use serde_json::{Value, json};
    use tokio::sync::mpsc::UnboundedReceiver;

    use crate::Core;
    use crate::protocol::{CoreEvent, MembershipView};
    use crate::store::MemorySessionStore;

    const ALICE: &str = "@alice:example.org";

    #[tokio::test]
    async fn a_message_is_foreground_work_until_it_is_sent_or_fails() {
        use matrix_sdk::send_queue::RoomSendQueueUpdate;

        let (core, _events) = Core::new("sending", Box::new(MemorySessionStore::default()));
        let mut sending = std::collections::HashMap::new();
        let retry = |id: &str| RoomSendQueueUpdate::RetryEvent {
            transaction_id: id.into(),
        };

        super::track_sending(&core, &mut sending, &retry("a"));
        super::track_sending(&core, &mut sending, &retry("a"));
        super::track_sending(&core, &mut sending, &retry("b"));
        assert!(core.foreground_busy());

        super::track_sending(
            &core,
            &mut sending,
            &RoomSendQueueUpdate::SentEvent {
                transaction_id: "a".into(),
                event_id: ruma::event_id!("$a").to_owned(),
            },
        );
        assert!(core.foreground_busy());

        super::track_sending(
            &core,
            &mut sending,
            &RoomSendQueueUpdate::SendError {
                transaction_id: "b".into(),
                error: Arc::new(matrix_sdk::Error::UnknownError("test".into())),
                is_recoverable: false,
            },
        );
        assert!(!core.foreground_busy());
    }

    #[tokio::test]
    async fn stuck_foreground_work_stops_holding_background_work() {
        let (core, _events) = Core::new("stuck", Box::new(MemorySessionStore::default()));
        let stuck = core.begin_foreground_work();
        core.foreground.send_modify(|foreground| {
            foreground
                .holds
                .insert(stuck.id, Instant::now() + Duration::from_millis(50));
        });
        assert!(core.foreground_busy());

        tokio::time::timeout(Duration::from_secs(10), core.wait_for_foreground())
            .await
            .expect("the hold runs out");
        assert!(!core.foreground_busy());

        let other = core.begin_foreground_work();
        assert!(core.foreground_busy());
        drop(other);
        assert!(!core.foreground_busy());

        stuck.renew();
        assert!(core.foreground_busy());
    }

    #[test]
    fn state_changes_never_alert_even_when_a_room_rule_notifies_them() {
        let alertable = |event: Value| {
            let raw: Raw<ruma::events::AnySyncTimelineEvent> =
                serde_json::from_value(event).expect("event");
            crate::notifications::is_alertable_kind(&raw.deserialize().expect("deserialize"))
        };
        let state = |kind: &str, state_key: &str, content: Value| {
            json!({
                "type": kind, "state_key": state_key, "event_id": "$s", "sender": ALICE,
                "origin_server_ts": 1, "content": content
            })
        };

        assert!(!alertable(state(
            "m.room.create",
            "",
            json!({ "room_version": "11" })
        )));
        assert!(alertable(state(
            "m.room.member",
            "@bob:example.org",
            json!({ "membership": "knock" })
        )));
        assert!(alertable(state(
            "m.room.tombstone",
            "",
            json!({ "body": "moved", "replacement_room": "!new:example.org" })
        )));
        assert!(alertable(json!({
            "type": "m.room.message", "event_id": "$m", "sender": ALICE,
            "origin_server_ts": 1, "content": { "msgtype": "m.text", "body": "hi" }
        })));
    }

    #[test]
    fn an_alerted_event_is_alerted_once_and_forgotten_after_the_backfill_window() {
        let at = |ms: u64| MilliSecondsSinceUnixEpoch(ms.try_into().expect("timestamp"));
        let event_id = matrix_sdk::ruma::event_id!("$event");
        let mut alerted = std::collections::HashMap::new();

        assert!(super::first_alert(
            &mut alerted,
            at(100_000),
            event_id,
            at(100_000)
        ));
        assert!(!super::first_alert(
            &mut alerted,
            at(100_500),
            event_id,
            at(100_000)
        ));

        let other = matrix_sdk::ruma::event_id!("$other");
        assert!(super::first_alert(
            &mut alerted,
            at(500_000),
            other,
            at(500_000)
        ));
        assert!(!alerted.contains_key(event_id));
    }

    #[test]
    fn a_fresh_redecrypted_event_that_notifies_is_forwarded_once_and_stale_ones_are_not() {
        let raw: Raw<ruma::events::AnySyncTimelineEvent> = serde_json::from_value(json!({
            "type": "m.room.message",
            "event_id": "$late",
            "sender": ALICE,
            "origin_server_ts": 100_000,
            "content": { "msgtype": "m.text", "body": "hi @bob" }
        }))
        .expect("event");
        let event = TimelineEvent::from_plaintext(raw.clone());
        let at = |ms: u64| MilliSecondsSinceUnixEpoch(ms.try_into().expect("timestamp"));

        assert!(
            super::redecrypted_notification(&event, vec![Action::Notify], at(110_000)).is_some()
        );
        assert!(
            super::redecrypted_notification(&event, vec![Action::Notify], at(500_000)).is_none()
        );
        assert!(super::redecrypted_notification(&event, Vec::new(), at(110_000)).is_none());

        let utd = TimelineEvent::from_utd(
            raw,
            UnableToDecryptInfo {
                session_id: None,
                reason: UnableToDecryptReason::Unknown,
            },
        );
        assert!(super::redecrypted_notification(&utd, vec![Action::Notify], at(110_000)).is_none());
    }

    fn member<T>(
        event_id: &str,
        user_id: &str,
        content: &Value,
        previous: Option<&Value>,
    ) -> Raw<T> {
        let mut event = json!({
            "type": "m.room.member",
            "state_key": user_id,
            "sender": user_id,
            "event_id": event_id,
            "origin_server_ts": 1,
            "content": content,
        });
        if let Some(previous) = previous {
            event["unsigned"] = json!({ "prev_content": previous });
        }
        Raw::new(&event).unwrap().cast_unchecked()
    }

    fn changes(
        events: &mut UnboundedReceiver<CoreEvent>,
    ) -> Vec<(String, String, Option<String>, Option<String>)> {
        std::iter::from_fn(|| events.try_recv().ok())
            .filter_map(|event| match event {
                CoreEvent::ProfileChanged {
                    room_id,
                    user_id,
                    display_name,
                    avatar_url,
                } => Some((
                    room_id.to_string(),
                    user_id.to_string(),
                    display_name,
                    avatar_url,
                )),
                _ => None,
            })
            .collect()
    }

    #[tokio::test]
    async fn a_rename_carries_the_room_and_the_new_profile() {
        let server = MatrixMockServer::new().await;
        let room_id = room_id!("!room:example.org");
        let client = server.client_builder().build().await;
        let (core, mut events) = Core::new("watchers", Box::new(MemorySessionStore::default()));
        crate::test_support::sign_in(&core, &server, client.clone()).await;
        let session = core.signed_in().unwrap();
        session.watch_profile_changes();
        let old = json!({ "membership": "join", "displayname": "Alice" });
        let new = json!({
            "membership": "join",
            "displayname": "Alicia",
            "avatar_url": "mxc://example.org/alicia"
        });
        let recoloured = json!({
            "membership": "join",
            "displayname": "Alicia",
            "avatar_url": "mxc://example.org/alicia",
            "eu.she-a.color": { "on_light": "#123456" }
        });

        server
            .sync_room(
                &client,
                JoinedRoomBuilder::new(room_id)
                    .add_timeline_event(member("$renamed", ALICE, &new, Some(&old)))
                    .add_timeline_event(member("$recoloured", ALICE, &recoloured, Some(&new))),
            )
            .await;

        assert_eq!(
            changes(&mut events),
            [(
                room_id.to_string(),
                ALICE.to_owned(),
                Some("Alicia".to_owned()),
                Some("mxc://example.org/alicia".to_owned()),
            )]
        );
    }

    #[tokio::test]
    async fn accepting_an_invite_announces_the_new_member() {
        let server = MatrixMockServer::new().await;
        let room_id = room_id!("!room:example.org");
        let client = server.client_builder().build().await;
        let (core, mut events) = Core::new("watchers", Box::new(MemorySessionStore::default()));
        crate::test_support::sign_in(&core, &server, client.clone()).await;
        let session = core.signed_in().unwrap();
        session.watch_profile_changes();
        let invited = json!({ "membership": "invite", "displayname": "Alice" });
        let joined = json!({ "membership": "join", "displayname": "Alice" });
        let left = json!({ "membership": "leave", "displayname": "Alice" });

        server
            .sync_room(
                &client,
                JoinedRoomBuilder::new(room_id)
                    .add_timeline_event(member("$joined", ALICE, &joined, Some(&invited)))
                    .add_timeline_event(member("$left", ALICE, &left, Some(&joined)))
                    .add_timeline_event(member("$rejoined", ALICE, &joined, Some(&left))),
            )
            .await;

        let alice = (
            room_id.to_string(),
            ALICE.to_owned(),
            Some("Alice".to_owned()),
            None,
        );
        assert_eq!(changes(&mut events), [alice.clone(), alice]);
    }

    #[tokio::test]
    async fn an_older_member_event_in_the_timeline_keeps_the_loaded_member_list() {
        let server = MatrixMockServer::new().await;
        let room_id = room_id!("!room:example.org");
        let client = server.client_builder().build().await;
        let (core, _events) = Core::new("watchers", Box::new(MemorySessionStore::default()));
        crate::test_support::sign_in(&core, &server, client.clone()).await;
        let session = core.signed_in().unwrap();
        session.watch_profile_changes();
        let joined = |event_id: &str, origin_server_ts: u64| {
            Raw::new(&json!({
                "type": "m.room.member",
                "state_key": ALICE,
                "sender": ALICE,
                "event_id": event_id,
                "origin_server_ts": origin_server_ts,
                "content": { "membership": "join", "displayname": "Alice" },
            }))
            .unwrap()
        };
        server
            .sync_room(&client, JoinedRoomBuilder::new(room_id))
            .await;
        server
            .mock_get_members()
            .ok(vec![joined("$current", 100).cast_unchecked()])
            .mount()
            .await;
        let room = client.get_room(room_id).unwrap();
        room.sync_members().await.unwrap();
        session.note_members_loaded(room_id);

        server
            .sync_room(
                &client,
                JoinedRoomBuilder::new(room_id)
                    .add_timeline_event(joined("$earlier", 50).cast_unchecked()),
            )
            .await;

        assert!(room.are_members_synced());
        assert!(session.members_recently_loaded(room_id));
    }

    #[tokio::test]
    async fn every_membership_transition_announces_a_member_change() {
        let server = MatrixMockServer::new().await;
        let room_id = room_id!("!room:example.org");
        let client = server.client_builder().build().await;
        let (core, mut events) = Core::new("watchers", Box::new(MemorySessionStore::default()));
        crate::test_support::sign_in(&core, &server, client.clone()).await;
        let session = core.signed_in().unwrap();
        session.watch_profile_changes();
        let state = |membership: &str| json!({ "membership": membership });
        let (invite, join, leave, ban) =
            (state("invite"), state("join"), state("leave"), state("ban"));

        server
            .sync_room(
                &client,
                JoinedRoomBuilder::new(room_id)
                    .add_state_event(member("$state", "@bob:example.org", &join, None))
                    .add_timeline_event(member("$invited", ALICE, &invite, None))
                    .add_timeline_event(member("$joined", ALICE, &join, Some(&invite)))
                    .add_timeline_event(member("$kicked", ALICE, &leave, Some(&join)))
                    .add_timeline_event(member("$banned", ALICE, &ban, Some(&leave)))
                    .add_timeline_event(member("$unbanned", ALICE, &leave, Some(&ban)))
                    .add_timeline_event(member("$rejoined", ALICE, &join, Some(&leave))),
            )
            .await;

        let announced: Vec<_> = std::iter::from_fn(|| events.try_recv().ok())
            .filter_map(|event| match event {
                CoreEvent::MembersChanged {
                    room_id: id,
                    member: Some(member),
                } if id == room_id => Some((member.user_id.to_string(), member.membership)),
                _ => None,
            })
            .collect();
        let alice = |membership| (ALICE.to_owned(), membership);
        assert_eq!(
            announced,
            [
                ("@bob:example.org".to_owned(), MembershipView::Join),
                alice(MembershipView::Invite),
                alice(MembershipView::Join),
                alice(MembershipView::Leave),
                alice(MembershipView::Ban),
                alice(MembershipView::Leave),
                alice(MembershipView::Join),
            ]
        );
    }

    #[tokio::test]
    async fn a_timeline_rename_without_prev_content_still_counts() {
        let server = MatrixMockServer::new().await;
        let room_id = room_id!("!room:example.org");
        let client = server.client_builder().build().await;
        let (core, mut events) = Core::new("watchers", Box::new(MemorySessionStore::default()));
        crate::test_support::sign_in(&core, &server, client.clone()).await;
        let session = core.signed_in().unwrap();
        session.watch_profile_changes();
        let bob = json!({ "membership": "join", "displayname": "Bob" });
        let alicia = json!({ "membership": "join", "displayname": "Alicia" });

        server
            .sync_room(
                &client,
                JoinedRoomBuilder::new(room_id)
                    .add_state_event(member("$state", "@bob:example.org", &bob, None))
                    .add_timeline_event(member("$renamed", ALICE, &alicia, None)),
            )
            .await;

        assert_eq!(
            changes(&mut events),
            [(
                room_id.to_string(),
                ALICE.to_owned(),
                Some("Alicia".to_owned()),
                None
            )]
        );
    }

    #[tokio::test]
    async fn an_ignored_user_is_not_reported_as_typing() {
        let server = MatrixMockServer::new().await;
        let room_id = room_id!("!room:example.org");
        let client = server.client_builder().build().await;
        let (core, mut events) = Core::new("watchers", Box::new(MemorySessionStore::default()));
        crate::test_support::sign_in(&core, &server, client.clone()).await;
        let session = core.signed_in().unwrap();
        session.watch_ephemeral();
        let factory = EventFactory::new();
        let troll = user_id!("@troll:example.org");
        let bob = user_id!("@bob:example.org");

        server
            .mock_sync()
            .ok_and_run(&client, |sync| {
                sync.add_global_account_data(factory.ignored_user_list([troll.to_owned()]));
                sync.add_joined_room(
                    JoinedRoomBuilder::new(room_id).add_typing(factory.typing(vec![troll, bob])),
                );
            })
            .await;

        let typing: Vec<_> = std::iter::from_fn(|| events.try_recv().ok())
            .filter_map(|event| match event {
                CoreEvent::Typing { user_ids, .. } => Some(user_ids),
                _ => None,
            })
            .collect();
        assert_eq!(typing, [vec![bob.to_owned()]]);
    }

    #[tokio::test]
    async fn a_thread_reply_from_sync_names_its_thread() {
        let server = MatrixMockServer::new().await;
        let room_id = room_id!("!room:example.org");
        let client = server.client_builder().build().await;
        let (core, mut events) = Core::new("watchers", Box::new(MemorySessionStore::default()));
        crate::test_support::sign_in(&core, &server, client.clone()).await;
        let session = core.signed_in().unwrap();
        session.watch_thread_replies();
        let message = |event_id: &str, relation: Value| -> Raw<super::AnySyncTimelineEvent> {
            Raw::new(&json!({
                "type": "m.room.message",
                "sender": ALICE,
                "event_id": event_id,
                "origin_server_ts": 42,
                "content": { "msgtype": "m.text", "body": "hi", "m.relates_to": relation },
            }))
            .unwrap()
            .cast_unchecked()
        };

        server
            .sync_room(
                &client,
                JoinedRoomBuilder::new(room_id)
                    .add_timeline_event(message("$plain", json!({})))
                    .add_timeline_event(message(
                        "$reply",
                        json!({ "rel_type": "m.thread", "event_id": "$root" }),
                    )),
            )
            .await;

        let replies: Vec<_> = std::iter::from_fn(|| events.try_recv().ok())
            .filter_map(|event| match event {
                CoreEvent::ThreadReply {
                    room_id,
                    root_id,
                    sender,
                    timestamp,
                } => Some((
                    room_id.to_string(),
                    root_id.to_string(),
                    sender.to_string(),
                    timestamp,
                )),
                _ => None,
            })
            .collect();
        assert_eq!(
            replies,
            [(
                room_id.to_string(),
                "$root".to_owned(),
                ALICE.to_owned(),
                42
            )]
        );
    }

    #[tokio::test]
    async fn a_limited_sync_timeline_reports_a_gap() {
        let server = MatrixMockServer::new().await;
        let busy = room_id!("!busy:example.org");
        let quiet = room_id!("!quiet:example.org");
        let client = server.client_builder().build().await;
        let (core, mut events) = Core::new("watchers", Box::new(MemorySessionStore::default()));
        crate::test_support::sign_in(&core, &server, client.clone()).await;
        let session = core.signed_in().unwrap();
        session.watch_timeline_gaps();

        server
            .mock_sync()
            .ok_and_run(&client, |builder| {
                builder
                    .add_joined_room(JoinedRoomBuilder::new(busy).set_timeline_limited())
                    .add_joined_room(JoinedRoomBuilder::new(quiet));
            })
            .await;
        tokio::task::yield_now().await;

        let gaps: Vec<_> = std::iter::from_fn(|| events.try_recv().ok())
            .filter_map(|event| match event {
                CoreEvent::TimelineGap { room_id } => Some(room_id.map(|id| id.to_string())),
                _ => None,
            })
            .collect();
        assert_eq!(gaps, [Some(busy.to_string())]);
    }
}
