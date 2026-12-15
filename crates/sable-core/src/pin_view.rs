//! The pinned messages of a room as a view the core keeps current and pushes to the
//! frontend: the list, what this account has not seen, and the pins resolved so far.

use std::collections::HashSet;

use futures_util::StreamExt;
use futures_util::stream::FuturesUnordered;
use matrix_sdk::ruma::{OwnedEventId, OwnedRoomId};
use tokio::sync::broadcast::{self, error::RecvError};

use crate::SignedIn;
use crate::api::timeline::SubscribePinsOk;
use crate::pin_marker::{PinMarker, read_state};
use crate::protocol::{
    CoreEvent, PinnedViewChange, RpcCode, RpcError, SubscriptionId, TimelineItemView,
};
use crate::view_task::{Deadline, RELOAD_DELAY};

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
    /// A broadcast nobody listens to costs nothing, so rooms without a subscription are free.
    pub(crate) fn signal_pins(&self, signal: PinSignal) {
        let _ = self.state().pin_signals.send(signal);
    }

    /// Listening starts before the state is read, so a change during the read is
    /// applied on top of it rather than lost.
    pub(crate) async fn subscribe_pins(
        &self,
        room_id: OwnedRoomId,
    ) -> Result<SubscribePinsOk, RpcError> {
        let signals = self.state().pin_signals.subscribe();
        let subscription = self.core().allocate_subscription();
        let (pinned, marker) = self.pin_state(&room_id).await?;
        let pins = read_state(pinned.clone(), marker.as_ref());

        self.register_view(subscription, |session| {
            let room_id = room_id.clone();
            async move {
                run(&session, room_id, subscription, signals, pinned, marker).await;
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
            .lock()
            .contains_key(&subscription)
        {
            return Err(RpcCode::UnknownSubscription.into());
        }
        self.signal_pins(PinSignal::Resolve {
            subscription,
            start,
            stop,
        });
        Ok(())
    }
}

async fn resolve(
    session: &SignedIn,
    room_id: &OwnedRoomId,
    ids: Vec<OwnedEventId>,
) -> (Vec<OwnedEventId>, Vec<TimelineItemView>) {
    let items = session
        .event_items(room_id, &ids)
        .await
        .unwrap_or_else(|error| {
            tracing::debug!(?error, "pins unavailable");
            Vec::new()
        });
    (ids, items)
}

async fn run(
    session: &SignedIn,
    room_id: OwnedRoomId,
    subscription: SubscriptionId,
    mut signals: broadcast::Receiver<PinSignal>,
    mut pinned: Vec<OwnedEventId>,
    mut marker: Option<PinMarker>,
) {
    let mut shown = read_state(pinned.clone(), marker.as_ref());
    let mut settled: HashSet<OwnedEventId> = HashSet::new();
    let mut pending: HashSet<OwnedEventId> = HashSet::new();
    let mut resolving = FuturesUnordered::new();
    let mut reload_at = Deadline::default();
    let mut reload_marker = false;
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
                    let missing: Vec<OwnedEventId> = pinned
                        .iter()
                        .rev()
                        .skip(start)
                        .take(stop.saturating_add(1).saturating_sub(start))
                        .filter(|id| !settled.contains(*id) && !pending.contains(*id))
                        .cloned()
                        .collect();
                    if !missing.is_empty() {
                        pending.extend(missing.iter().cloned());
                        resolving.push(resolve(session, &room_id, missing));
                    }
                }
                Ok(_) => {}
                Err(RecvError::Lagged(_)) => {
                    reload_marker = true;
                    reload_at.request(RELOAD_DELAY);
                }
                Err(RecvError::Closed) => return,
            },
            Some((ids, items)) = resolving.next(), if !resolving.is_empty() => {
                for id in &ids {
                    pending.remove(id);
                    settled.insert(id.clone());
                }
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
            () = reload_at.due() => {
                reload_at.clear();
                match session.pinned_events(&room_id).await {
                    Ok(next) => pinned = next,
                    Err(error) => tracing::debug!(?error, "pins unavailable"),
                }
                if std::mem::take(&mut reload_marker) {
                    match session.stored_pin_marker(&room_id).await {
                        Ok(next) => marker = next,
                        Err(error) => tracing::debug!(?error, "pin marker unavailable"),
                    }
                }
                apply = true;
            }
        }
        if apply {
            let next = read_state(pinned.clone(), marker.as_ref());
            if next != shown {
                settled.retain(|id| pinned.contains(id));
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
    use matrix_sdk::test_utils::mocks::MatrixMockServer;
    use matrix_sdk_test::JoinedRoomBuilder;
    use serde_json::{Value, json};
    use tokio::sync::mpsc::UnboundedReceiver;
    use wiremock::matchers::{method, path, path_regex};
    use wiremock::{Mock, ResponseTemplate};

    use super::*;
    use crate::Core;
    use crate::api::SessionHandler;
    use crate::api::timeline::UnsubscribeParams;
    use crate::pin_marker::pins_hash;

    const ROOM: &str = "!room:example.org";

    fn raw<T>(event: &Value) -> Raw<T> {
        Raw::new(event).unwrap().cast_unchecked()
    }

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
            f.session.signal_pins(PinSignal::Pinned {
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

        f.session.signal_pins(PinSignal::Set {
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
        Mock::given(method("GET"))
            .and(path_regex(r"/relations/"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "chunk": [] })))
            .mount(f.server.server())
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
    async fn a_pin_asked_for_twice_is_resolved_once() {
        let mut f = fixture(&["a"]).await;
        mount_relations(&f).await;
        mount_event(&f, "a", true).await;
        let opened = f.session.subscribe_pins(f.room_id.clone()).await.unwrap();

        f.session.resolve_pins(opened.subscription, 0, 0).unwrap();
        f.session.resolve_pins(opened.subscription, 0, 0).unwrap();
        next_change(&mut f.events, opened.subscription).await;
        tokio::time::sleep(Duration::from_millis(200)).await;

        assert!(no_more_pushes(&mut f.events));
    }

    #[tokio::test]
    async fn asking_a_closed_subscription_is_refused() {
        let f = fixture(&["a"]).await;

        assert!(f.session.resolve_pins(SubscriptionId(999), 0, 0).is_err());
    }

    #[tokio::test]
    async fn unsubscribing_stops_the_events() {
        let mut f = fixture(&["a"]).await;
        let opened = f.session.subscribe_pins(f.room_id.clone()).await.unwrap();

        UnsubscribeParams {
            subscription: opened.subscription,
        }
        .run(&f.session)
        .await
        .unwrap();
        f.session.signal_pins(PinSignal::Set {
            room_id: f.room_id.clone(),
            pinned: Some(ids(&["a", "b"])),
            marker: None,
        });
        tokio::time::sleep(Duration::from_millis(200)).await;

        assert!(no_more_pushes(&mut f.events));
        assert!(f.session.state().subscriptions.lock().is_empty());
    }
}
