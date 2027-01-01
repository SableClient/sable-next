//! The pinned messages of a room as a view the core keeps current and pushes to the
//! frontend: the list, what this account has not seen, and the pins resolved so far.

use std::collections::HashSet;

use futures_util::StreamExt;
use futures_util::stream::FuturesUnordered;
use matrix_sdk::executor::{JoinHandleExt, spawn};
use matrix_sdk::ruma::{OwnedEventId, OwnedRoomId};
use matrix_sdk_ui::sync_service::State as SyncState;
use serde::Serialize;
use tokio::sync::broadcast::{self, error::RecvError};

use crate::SignedIn;
use crate::pin_marker::{PinMarker, read_state};
use crate::protocol::{
    CoreEvent, PinReadStateView, PinnedViewChange, RpcCode, RpcError, SubscriptionId,
    TimelineItemView,
};
use crate::view_task::{Deadline, RELOAD_DELAY, Retry};

/// Later changes arrive as `pinned_view_diff` events for `subscription`. No pin is
/// resolved until `resolve_pins` asks for it.
#[derive(Debug, Serialize)]
#[sable_macros::wire(inline)]
pub struct SubscribePinsOk {
    pub subscription: SubscriptionId,
    pub pins: PinReadStateView,
}

pub(crate) const PINNED_EVENTS: &str = "m.room.pinned_events";

#[derive(Debug, Clone)]
pub(crate) enum PinSignal {
    /// `m.room.pinned_events` changed.
    Pinned { room_id: OwnedRoomId },
    /// The stored marker changed, possibly from another device.
    Marker { room_id: OwnedRoomId },
    /// What a write by this device left behind, applied without waiting for it to sync back.
    Set {
        room_id: OwnedRoomId,
        pinned: Option<Vec<OwnedEventId>>,
        marker: Option<PinMarker>,
    },
    /// Display order is newest first.
    Resolve {
        subscription: SubscriptionId,
        start: usize,
        stop: usize,
    },
}

impl SignedIn {
    /// Listening starts before the state is read, so a change during the read is
    /// applied on top of it rather than lost.
    pub(crate) async fn subscribe_pins(
        &self,
        room_id: OwnedRoomId,
    ) -> Result<SubscribePinsOk, RpcError> {
        let signals = self.signals::<PinSignal>();
        let subscription = self.core().allocate_subscription();
        self.room(&room_id)?;
        let read = self.pin_state(&room_id).await;
        let failed = read.is_err();
        let (pinned, marker) = read.unwrap_or_else(|error| {
            tracing::debug!(?error, "pins unavailable");
            (Vec::new(), None)
        });
        let pins = read_state(pinned.clone(), marker.as_ref());

        self.register_view(subscription, |session| {
            let room_id = room_id.clone();
            async move {
                run(
                    &session,
                    room_id,
                    subscription,
                    signals,
                    pinned,
                    marker,
                    failed,
                )
                .await;
            }
        })?;
        Ok(SubscribePinsOk { subscription, pins })
    }

    pub(crate) fn resolve_pins(
        &self,
        subscription: SubscriptionId,
        start: usize,
        stop: usize,
    ) -> Result<(), RpcError> {
        if !self
            .state()
            .subscriptions
            .open
            .lock()
            .contains_key(&subscription)
        {
            return Err(RpcCode::UnknownSubscription.into());
        }
        self.signal(PinSignal::Resolve {
            subscription,
            start,
            stop,
        });
        Ok(())
    }
}

async fn resolve(
    session: SignedIn,
    room_id: OwnedRoomId,
    ids: Vec<OwnedEventId>,
) -> (Vec<OwnedEventId>, Vec<TimelineItemView>, Vec<OwnedEventId>) {
    let (items, unreached) = session
        .load_event_items(&room_id, &ids)
        .await
        .unwrap_or_else(|error| {
            tracing::debug!(?error, "pins unavailable");
            (Vec::new(), Vec::new())
        });
    (ids, items, unreached)
}

#[derive(Default)]
struct Resolution {
    settled: HashSet<OwnedEventId>,
    pending: HashSet<OwnedEventId>,
    unreached: HashSet<OwnedEventId>,
}

impl Resolution {
    fn begin<'a>(
        &mut self,
        ids: impl Iterator<Item = &'a OwnedEventId>,
    ) -> Option<Vec<OwnedEventId>> {
        let missing: Vec<OwnedEventId> = ids
            .filter(|id| !self.settled.contains(*id) && !self.pending.contains(*id))
            .cloned()
            .collect();
        self.pending.extend(missing.iter().cloned());
        (!missing.is_empty()).then_some(missing)
    }

    fn retry(&mut self, pinned: &[OwnedEventId]) -> Option<Vec<OwnedEventId>> {
        let unreached = std::mem::take(&mut self.unreached);
        self.begin(pinned.iter().filter(|id| unreached.contains(*id)))
    }

    fn finish(
        &mut self,
        mut ids: Vec<OwnedEventId>,
        missed: Vec<OwnedEventId>,
    ) -> Vec<OwnedEventId> {
        for id in &ids {
            self.pending.remove(id);
        }
        ids.retain(|id| !missed.contains(id));
        self.settled.extend(ids.iter().cloned());
        self.unreached.extend(missed);
        ids
    }
}

async fn reload(
    session: &SignedIn,
    room_id: &OwnedRoomId,
    pinned: &mut Vec<OwnedEventId>,
    marker: Option<&mut Option<PinMarker>>,
) -> bool {
    let read = session.pinned_events(room_id).await;
    let loaded = read.is_ok();
    match read {
        Ok(next) => *pinned = next,
        Err(error) => tracing::debug!(?error, "pins unavailable"),
    }
    if let Some(marker) = marker {
        match session.stored_pin_marker(room_id).await {
            Ok(next) => *marker = next,
            Err(error) => tracing::debug!(?error, "pin marker unavailable"),
        }
    }
    loaded
}

async fn run(
    session: &SignedIn,
    room_id: OwnedRoomId,
    subscription: SubscriptionId,
    mut signals: broadcast::Receiver<PinSignal>,
    mut pinned: Vec<OwnedEventId>,
    mut marker: Option<PinMarker>,
    failed: bool,
) {
    let mut sync = session.sync_service().state();
    let mut retry = Retry::after(failed);
    let mut shown = read_state(pinned.clone(), marker.as_ref());
    let mut resolution = Resolution::default();
    let mut resolving = FuturesUnordered::new();
    let look_up = |ids| spawn(resolve(session.clone(), room_id.clone(), ids)).abort_on_drop();
    let mut reload_at = Deadline::default();
    let mut reload_marker = failed;
    let emit = |change| {
        session.emit_if_current(CoreEvent::PinnedViewDiff {
            subscription,
            changes: vec![change],
        });
    };

    loop {
        let mut apply = false;
        tokio::select! {
            signal = signals.recv() => match signal {
                Ok(PinSignal::Pinned { room_id: room }) if room == room_id => {
                    reload_at.request(RELOAD_DELAY);
                }
                Ok(PinSignal::Marker { room_id: room }) if room == room_id => {
                    reload_marker = true;
                    reload_at.request(RELOAD_DELAY);
                }
                Ok(PinSignal::Set { room_id: room, pinned: next, marker: next_marker })
                    if room == room_id =>
                {
                    if let Some(next) = next {
                        pinned = next;
                    }
                    if next_marker.is_some() {
                        marker = next_marker;
                    }
                    apply = true;
                }
                Ok(PinSignal::Resolve { subscription: id, start, stop }) if id == subscription => {
                    let asked = pinned
                        .iter()
                        .rev()
                        .skip(start)
                        .take(stop.saturating_add(1).saturating_sub(start));
                    if let Some(missing) = resolution.begin(asked) {
                        resolving.push(look_up(missing));
                    }
                }
                Ok(_) => {}
                Err(RecvError::Lagged(_)) => {
                    reload_marker = true;
                    reload_at.request(RELOAD_DELAY);
                }
                Err(RecvError::Closed) => return,
            },
            state = sync.next() => match state {
                Some(SyncState::Running) => {
                    if retry.has_failed() {
                        retry = Retry::default();
                        reload_at.request(RELOAD_DELAY);
                    }
                    if let Some(missing) = resolution.retry(&pinned) {
                        resolving.push(look_up(missing));
                    }
                }
                Some(_) => {}
                None => return,
            },
            Some(Ok((ids, items, missed))) = resolving.next(), if !resolving.is_empty() => {
                let ids = resolution.finish(ids, missed);
                let listed: HashSet<&OwnedEventId> = pinned.iter().collect();
                let items: Vec<TimelineItemView> = items
                    .into_iter()
                    .filter(|item| item.event_id.as_ref().is_some_and(|id| listed.contains(id)))
                    .collect();
                let settled_now: Vec<OwnedEventId> =
                    ids.into_iter().filter(|id| listed.contains(id)).collect();
                if !settled_now.is_empty() {
                    emit(PinnedViewChange::Resolved { items, settled: settled_now });
                }
            }
            () = retry.due() => reload_at.request(RELOAD_DELAY),
            () = reload_at.due() => {
                reload_at.clear();
                let marker = std::mem::take(&mut reload_marker).then_some(&mut marker);
                let loaded = reload(session, &room_id, &mut pinned, marker).await;
                retry.loaded(loaded);
                reload_marker |= !loaded;
                apply = true;
            }
        }
        if apply {
            let next = read_state(pinned.clone(), marker.as_ref());
            if next != shown {
                resolution.settled.retain(|id| pinned.contains(id));
                shown = next.clone();
                emit(PinnedViewChange::Pins { pins: next });
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use matrix_sdk::ruma::events::{AnyRoomAccountDataEvent, AnySyncStateEvent};
    use matrix_sdk::ruma::serde::Raw;
    use matrix_sdk::ruma::{EventId, OwnedRoomId, room_id};
    use matrix_sdk::test_utils::client::{mock_session_meta, mock_session_tokens_with_refresh};
    use matrix_sdk::test_utils::mocks::MatrixMockServer;
    use matrix_sdk_test::JoinedRoomBuilder;
    use serde_json::json;
    use tokio::sync::mpsc::UnboundedReceiver;
    use wiremock::matchers::{header, method, path, path_regex};
    use wiremock::{Mock, ResponseTemplate};

    use super::*;
    use crate::Core;

    use crate::pin_marker::pins_hash;
    use crate::test_support::{get_match, post, raw};

    const ROOM: &str = "!room:example.org";

    fn ids(names: &[&str]) -> Vec<OwnedEventId> {
        names
            .iter()
            .map(|name| OwnedEventId::try_from(format!("${name}")).unwrap())
            .collect()
    }

    fn pinned_event(names: &[&str]) -> Raw<AnySyncStateEvent> {
        raw(&json!({
            "type": PINNED_EVENTS,
            "state_key": "",
            "sender": "@alice:example.org",
            "event_id": format!("$pins{}", names.len()),
            "origin_server_ts": 1,
            "content": { "pinned": names.iter().map(|name| format!("${name}")).collect::<Vec<_>>() },
        }))
    }

    fn marker_event(names: &[&str]) -> Raw<AnyRoomAccountDataEvent> {
        let seen = ids(names);
        raw(&json!({
            "type": crate::pin_marker::PIN_MARKER_EVENT,
            "content": {
                "hash": pins_hash(&seen),
                "count": seen.len(),
                "last_seen_id": seen.last().unwrap(),
            },
        }))
    }

    struct Fixture {
        server: MatrixMockServer,
        client: matrix_sdk::Client,
        room_id: OwnedRoomId,
        session: SignedIn,
        events: UnboundedReceiver<CoreEvent>,
        _core: std::sync::Arc<Core>,
    }

    async fn fixture(pinned: &[&str]) -> Fixture {
        let server = MatrixMockServer::new().await;
        let room_id = room_id!("!room:example.org").to_owned();
        let client = server.client_builder().build().await;
        let (core, events) = crate::test_support::signed_in_core(&server, client.clone()).await;
        let session = core.signed_in().unwrap();
        session.watch_power_levels();
        session.watch_room_rules();
        server
            .sync_room(
                &client,
                JoinedRoomBuilder::new(&room_id).add_state_event(pinned_event(pinned)),
            )
            .await;
        Fixture {
            server,
            client,
            room_id,
            session,
            events,
            _core: core,
        }
    }

    async fn next_change(
        events: &mut UnboundedReceiver<CoreEvent>,
        subscription: SubscriptionId,
    ) -> PinnedViewChange {
        tokio::time::timeout(Duration::from_secs(10), async {
            loop {
                match events.recv().await.expect("core events closed") {
                    CoreEvent::PinnedViewDiff {
                        subscription: id,
                        mut changes,
                    } if id == subscription => return changes.remove(0),
                    _ => {}
                }
            }
        })
        .await
        .expect("no pinned view diff")
    }

    fn no_more_pushes(events: &mut UnboundedReceiver<CoreEvent>) -> bool {
        std::iter::from_fn(|| events.try_recv().ok())
            .all(|event| !matches!(event, CoreEvent::PinnedViewDiff { .. }))
    }

    #[tokio::test]
    async fn subscribing_returns_the_pins_and_what_is_unread_without_resolving_any() {
        let f = fixture(&["a", "b"]).await;
        f.server
            .sync_room(
                &f.client,
                JoinedRoomBuilder::new(&f.room_id).add_account_data(marker_event(&["a"])),
            )
            .await;

        let opened = f.session.subscribe_pins(f.room_id.clone()).await.unwrap();

        assert_eq!(opened.pins.pinned_ids, ids(&["a", "b"]));
        assert_eq!(opened.pins.unread, 1);
        assert_eq!(opened.pins.fresh_ids, ids(&["b"]));
        let requests = f.server.server().received_requests().await.unwrap();
        assert!(
            requests
                .iter()
                .all(|request| !request.url.path().contains("/event/"))
        );
    }

    #[tokio::test]
    async fn a_pin_change_is_pushed_once_for_a_burst() {
        let mut f = fixture(&["a"]).await;
        let opened = f.session.subscribe_pins(f.room_id.clone()).await.unwrap();

        f.server
            .sync_room(
                &f.client,
                JoinedRoomBuilder::new(&f.room_id).add_state_event(pinned_event(&["a", "b"])),
            )
            .await;
        for _ in 0..3 {
            f.session.signal(PinSignal::Pinned {
                room_id: f.room_id.clone(),
            });
        }

        let PinnedViewChange::Pins { pins } = next_change(&mut f.events, opened.subscription).await
        else {
            panic!("expected the pins");
        };
        assert_eq!(pins.pinned_ids, ids(&["a", "b"]));
        tokio::time::sleep(RELOAD_DELAY * 2).await;
        assert!(no_more_pushes(&mut f.events));
    }

    #[tokio::test]
    async fn a_marker_from_another_device_clears_the_unread_count() {
        let mut f = fixture(&["a", "b"]).await;
        let opened = f.session.subscribe_pins(f.room_id.clone()).await.unwrap();
        assert_eq!(opened.pins.unread, 2);

        f.server
            .sync_room(
                &f.client,
                JoinedRoomBuilder::new(&f.room_id).add_account_data(marker_event(&["a", "b"])),
            )
            .await;

        let PinnedViewChange::Pins { pins } = next_change(&mut f.events, opened.subscription).await
        else {
            panic!("expected the pins");
        };
        assert_eq!(pins.unread, 0);
    }

    #[tokio::test]
    async fn a_write_right_after_subscribing_is_not_lost() {
        let mut f = fixture(&["a"]).await;
        let opened = f.session.subscribe_pins(f.room_id.clone()).await.unwrap();

        f.session.signal(PinSignal::Set {
            room_id: f.room_id.clone(),
            pinned: Some(ids(&["a", "b"])),
            marker: None,
        });

        let PinnedViewChange::Pins { pins } = next_change(&mut f.events, opened.subscription).await
        else {
            panic!("expected the pins");
        };
        assert_eq!(pins.pinned_ids, ids(&["a", "b"]));
    }

    #[tokio::test]
    async fn marking_pins_seen_is_applied_before_the_echo() {
        let mut f = fixture(&["a", "b"]).await;
        f.server
            .mock_set_room_account_data(crate::pin_marker::PIN_MARKER_EVENT.into())
            .ok()
            .expect(1)
            .mount()
            .await;
        let opened = f.session.subscribe_pins(f.room_id.clone()).await.unwrap();

        f.session
            .mark_pins_seen(&f.room_id, ids(&["a", "b"]))
            .await
            .unwrap();

        let PinnedViewChange::Pins { pins } = next_change(&mut f.events, opened.subscription).await
        else {
            panic!("expected the pins");
        };
        assert_eq!(pins.unread, 0);
        assert_eq!(pins.fresh_ids, Vec::<OwnedEventId>::new());
    }

    async fn mount_event(f: &Fixture, id: &str, found: bool) {
        let endpoint = path(format!("/_matrix/client/v3/rooms/{ROOM}/event/${id}"));
        let response = if found {
            ResponseTemplate::new(200).set_body_json(json!({
                "type": "m.room.message", "event_id": format!("${id}"),
                "sender": "@alice:example.org", "origin_server_ts": 1, "room_id": ROOM,
                "content": { "msgtype": "m.text", "body": id },
            }))
        } else {
            ResponseTemplate::new(404)
                .set_body_json(json!({ "errcode": "M_NOT_FOUND", "error": "gone" }))
        };
        Mock::given(method("GET"))
            .and(endpoint)
            .respond_with(response)
            .mount(f.server.server())
            .await;
    }

    async fn mount_relations(f: &Fixture) {
        f.server.mock_room_state_encryption().plain().mount().await;
        get_match(&f.server, r"/relations/")
            .json(json!({ "chunk": [] }))
            .await;
    }

    #[tokio::test]
    async fn only_the_asked_range_is_resolved_newest_first() {
        let mut f = fixture(&["a", "b", "gone"]).await;
        mount_relations(&f).await;
        mount_event(&f, "b", true).await;
        mount_event(&f, "gone", false).await;
        let opened = f.session.subscribe_pins(f.room_id.clone()).await.unwrap();

        f.session.resolve_pins(opened.subscription, 0, 1).unwrap();

        let PinnedViewChange::Resolved { items, settled } =
            next_change(&mut f.events, opened.subscription).await
        else {
            panic!("expected resolved pins");
        };
        assert_eq!(items.len(), 1);
        assert_eq!(
            items[0].event_id.as_deref().map(EventId::as_str),
            Some("$b")
        );
        assert_eq!(settled, ids(&["gone", "b"]));
        let requests = f.server.server().received_requests().await.unwrap();
        assert!(
            requests
                .iter()
                .all(|request| !request.url.path().ends_with("/event/$a"))
        );
    }

    #[tokio::test]
    async fn a_pin_the_server_could_not_send_is_asked_for_again() {
        let mut f = fixture(&["a"]).await;
        mount_relations(&f).await;
        Mock::given(method("GET"))
            .and(path(format!("/_matrix/client/v3/rooms/{ROOM}/event/$a")))
            .respond_with(ResponseTemplate::new(502))
            .up_to_n_times(1)
            .mount(f.server.server())
            .await;
        let opened = f.session.subscribe_pins(f.room_id.clone()).await.unwrap();

        f.session.resolve_pins(opened.subscription, 0, 0).unwrap();
        tokio::time::sleep(Duration::from_millis(200)).await;
        assert!(no_more_pushes(&mut f.events));

        mount_event(&f, "a", true).await;
        f.session.resolve_pins(opened.subscription, 0, 0).unwrap();
        let PinnedViewChange::Resolved { items, settled } =
            next_change(&mut f.events, opened.subscription).await
        else {
            panic!("expected resolved pins");
        };
        assert_eq!(items.len(), 1);
        assert_eq!(settled, ids(&["a"]));
    }

    #[tokio::test]
    async fn pins_that_failed_to_load_arrive_later() {
        let mut f = fixture(&["a"]).await;
        let room_id = room_id!("!other:example.org").to_owned();
        f.server.sync_joined_room(&f.client, &room_id).await;
        get_match(&f.server, r"/state/m\.room\.pinned_events/")
            .with(ResponseTemplate::new(502))
            .await;

        let opened = f.session.subscribe_pins(room_id.clone()).await.unwrap();
        assert_eq!(opened.pins.pinned_ids, Vec::<OwnedEventId>::new());

        f.server
            .sync_room(
                &f.client,
                JoinedRoomBuilder::new(&room_id).add_state_event(pinned_event(&["a"])),
            )
            .await;
        let PinnedViewChange::Pins { pins } = next_change(&mut f.events, opened.subscription).await
        else {
            panic!("expected the pins");
        };
        assert_eq!(pins.pinned_ids, ids(&["a"]));
    }

    #[tokio::test]
    async fn pins_that_failed_to_load_are_read_again() {
        let mut f = fixture(&["a"]).await;
        let room_id = room_id!("!other:example.org").to_owned();
        f.server.sync_joined_room(&f.client, &room_id).await;
        let down = Mock::given(path_regex(r"/state/m\.room\.pinned_events/"))
            .respond_with(ResponseTemplate::new(502))
            .mount_as_scoped(f.server.server())
            .await;
        let opened = f.session.subscribe_pins(room_id).await.unwrap();

        drop(down);
        get_match(&f.server, r"/state/m\.room\.pinned_events/")
            .json(json!({ "pinned": ["$a"] }))
            .await;
        let PinnedViewChange::Pins { pins } = next_change(&mut f.events, opened.subscription).await
        else {
            panic!("expected the pins");
        };
        assert_eq!(pins.pinned_ids, ids(&["a"]));
    }

    #[tokio::test]
    async fn a_reload_does_not_block_on_a_lookup_that_is_renewing_the_login() {
        let server = MatrixMockServer::new().await;
        let client = server
            .client_builder()
            .unlogged()
            .on_builder(matrix_sdk::ClientBuilder::handle_refresh_tokens)
            .build()
            .await;
        client
            .restore_session(matrix_sdk::authentication::matrix::MatrixSession {
                meta: mock_session_meta(),
                tokens: mock_session_tokens_with_refresh(),
            })
            .await
            .unwrap();
        let room_id = room_id!("!room:example.org").to_owned();
        let (core, mut events) = crate::test_support::signed_in_core(&server, client.clone()).await;
        let session = core.signed_in().unwrap();
        server.sync_joined_room(&client, &room_id).await;
        post(&server, "/_matrix/client/v3/refresh")
            .with(
                ResponseTemplate::new(200)
                    .set_delay(RELOAD_DELAY * 3)
                    .set_body_json(json!({ "access_token": "renewed" })),
            )
            .await;
        get_match(&server, r"/state/m\.room\.pinned_events/")
            .and(header("authorization", "Bearer renewed"))
            .json(json!({ "pinned": ["$a", "$b"] }))
            .await;
        let unavailable = Mock::given(method("GET"))
            .and(path_regex(r"/state/m\.room\.pinned_events/"))
            .respond_with(ResponseTemplate::new(403))
            .mount_as_scoped(server.server())
            .await;
        let opened = session.subscribe_pins(room_id.clone()).await.unwrap();
        drop(unavailable);
        Mock::given(method("GET"))
            .respond_with(
                ResponseTemplate::new(401)
                    .set_body_json(json!({ "errcode": "M_UNKNOWN_TOKEN", "error": "expired" })),
            )
            .with_priority(200)
            .mount(server.server())
            .await;

        session.signal(PinSignal::Set {
            room_id: room_id.clone(),
            pinned: Some(ids(&["a"])),
            marker: None,
        });
        next_change(&mut events, opened.subscription).await;
        session.resolve_pins(opened.subscription, 0, 0).unwrap();
        session.signal(PinSignal::Pinned { room_id });

        let pins = loop {
            if let PinnedViewChange::Pins { pins } =
                next_change(&mut events, opened.subscription).await
            {
                break pins;
            }
        };
        assert_eq!(pins.pinned_ids, ids(&["a", "b"]));
    }

    #[test]
    fn only_unreached_pins_still_pinned_are_looked_up_again() {
        let pinned = ids(&["$loaded", "$unreached", "$loading"]);
        let mut resolution = Resolution::default();
        resolution.begin(pinned[..2].iter());
        resolution.finish(pinned[..2].to_vec(), ids(&["$unreached", "$unpinned"]));
        resolution.begin(pinned[2..].iter());

        assert_eq!(resolution.begin(pinned.iter()), Some(ids(&["$unreached"])));
        resolution.finish(ids(&["$unreached"]), ids(&["$unreached"]));

        assert_eq!(resolution.retry(&pinned), Some(ids(&["$unreached"])));
        assert_eq!(resolution.retry(&pinned), None);
    }
}
