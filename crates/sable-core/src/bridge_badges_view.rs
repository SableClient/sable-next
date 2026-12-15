//! Whether a space hides bridge badges for everyone, as a view the core keeps current
//! and pushes to the frontend.

use matrix_sdk::ruma::OwnedRoomId;
use matrix_sdk_ui::sync_service::State as SyncState;
use serde_json::Value;
use tokio::sync::broadcast::{self, error::RecvError};

use crate::SignedIn;
use crate::api::room_state::SubscribeBridgeBadgesOk;
use crate::protocol::{CoreEvent, RpcError, SubscriptionId};
use crate::view_task::{Deadline, RELOAD_DELAY};

pub(crate) const BRIDGE_BADGES_EVENT: &str = "moe.sable.space.bridge_badges";

#[derive(Debug, Clone)]
pub(crate) enum BridgeBadgesSignal {
    /// The state event of `room_id` changed.
    Changed { room_id: OwnedRoomId },
    /// What a write by this device left behind, applied without waiting for it to sync back.
    Set { room_id: OwnedRoomId, hidden: bool },
}

pub(crate) fn hides_badges(content: Option<&Value>) -> bool {
    content
        .and_then(|content| content.get("hidden"))
        .and_then(Value::as_bool)
        == Some(true)
}

impl SignedIn {
    pub(crate) fn signal_bridge_badges(&self, signal: BridgeBadgesSignal) {
        let _ = self.state().bridge_badges_signals.send(signal);
    }

    async fn space_hides_badges(&self, room_id: &OwnedRoomId) -> Result<bool, RpcError> {
        let content = self
            .room_state_event_content(
                room_id.clone(),
                BRIDGE_BADGES_EVENT.to_owned(),
                String::new(),
            )
            .await?;
        Ok(hides_badges(content.as_ref()))
    }

    /// Listening starts before the state is read, so a change during the read is
    /// applied on top of it rather than lost.
    pub(crate) async fn subscribe_bridge_badges(
        &self,
        room_id: OwnedRoomId,
    ) -> Result<SubscribeBridgeBadgesOk, RpcError> {
        let signals = self.state().bridge_badges_signals.subscribe();
        let subscription = self.core().allocate_subscription();
        let read = self.space_hides_badges(&room_id).await;
        let failed = read.is_err();
        let hidden = read.unwrap_or_else(|error| {
            tracing::debug!(?error, "space bridge badge setting unavailable");
            false
        });

        self.register_view(subscription, |session| {
            let room_id = room_id.clone();
            async move {
                run(&session, room_id, subscription, signals, hidden, failed).await;
            }
        })?;
        Ok(SubscribeBridgeBadgesOk {
            subscription,
            hidden,
        })
    }
}

async fn run(
    session: &SignedIn,
    room_id: OwnedRoomId,
    subscription: SubscriptionId,
    mut signals: broadcast::Receiver<BridgeBadgesSignal>,
    mut hidden: bool,
    mut failed: bool,
) {
    let mut sync = session.sync_service().state();
    let mut reload_at = Deadline::default();
    let emit = |hidden| {
        session.emit_if_current(CoreEvent::SpaceBridgeBadgesView {
            subscription,
            hidden,
        });
    };

    loop {
        tokio::select! {
            signal = signals.recv() => match signal {
                Ok(BridgeBadgesSignal::Changed { room_id: room }) if room == room_id => {
                    reload_at.request(RELOAD_DELAY);
                }
                Ok(BridgeBadgesSignal::Set { room_id: room, hidden: next }) if room == room_id => {
                    if next != hidden {
                        hidden = next;
                        emit(hidden);
                    }
                }
                Ok(_) => {}
                Err(RecvError::Lagged(_)) => reload_at.request(RELOAD_DELAY),
                Err(RecvError::Closed) => return,
            },
            state = sync.next() => match state {
                Some(SyncState::Running) if failed => reload_at.request(RELOAD_DELAY),
                Some(_) => {}
                None => return,
            },
            () = reload_at.due() => {
                reload_at.clear();
                match session.space_hides_badges(&room_id).await {
                    Ok(next) => {
                        failed = false;
                        if next != hidden {
                            hidden = next;
                            emit(hidden);
                        }
                    }
                    Err(error) => {
                        failed = true;
                        tracing::debug!(?error, "space bridge badge setting unavailable");
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use matrix_sdk::ruma::events::AnySyncStateEvent;
    use matrix_sdk::ruma::serde::Raw;
    use matrix_sdk::ruma::{OwnedRoomId, room_id};
    use matrix_sdk::test_utils::mocks::MatrixMockServer;
    use matrix_sdk_test::JoinedRoomBuilder;
    use serde_json::{Value, json};
    use tokio::sync::mpsc::UnboundedReceiver;

    use super::*;
    use crate::Core;
    use crate::api::SessionHandler;
    use crate::api::timeline::UnsubscribeParams;

    fn raw<T>(event: &Value) -> Raw<T> {
        Raw::new(event).unwrap().cast_unchecked()
    }

    fn badges_event(id: u32, hidden: bool) -> Raw<AnySyncStateEvent> {
        raw(&json!({
            "type": BRIDGE_BADGES_EVENT,
            "state_key": "",
            "sender": "@admin:example.org",
            "event_id": format!("$badges{id}"),
            "origin_server_ts": 1,
            "content": { "hidden": hidden },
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

    async fn fixture(hidden: Option<bool>) -> Fixture {
        let server = MatrixMockServer::new().await;
        let room_id = room_id!("!space:example.org").to_owned();
        let client = server.client_builder().build().await;
        let (core, events) = crate::test_support::signed_in_core(&server, client.clone()).await;
        let session = core.signed_in().unwrap();
        session.watch_power_levels();
        let mut room = JoinedRoomBuilder::new(&room_id);
        if let Some(hidden) = hidden {
            room = room.add_state_event(badges_event(1, hidden));
        }
        server.sync_room(&client, room).await;
        Fixture {
            server,
            client,
            room_id,
            session,
            events,
            _core: core,
        }
    }

    async fn next_hidden(
        events: &mut UnboundedReceiver<CoreEvent>,
        subscription: SubscriptionId,
    ) -> bool {
        tokio::time::timeout(Duration::from_secs(10), async {
            loop {
                match events.recv().await.expect("core events closed") {
                    CoreEvent::SpaceBridgeBadgesView {
                        subscription: id,
                        hidden,
                    } if id == subscription => return hidden,
                    _ => {}
                }
            }
        })
        .await
        .expect("no badge push")
    }

    fn no_more_pushes(events: &mut UnboundedReceiver<CoreEvent>) -> bool {
        std::iter::from_fn(|| events.try_recv().ok())
            .all(|event| !matches!(event, CoreEvent::SpaceBridgeBadgesView { .. }))
    }

    #[tokio::test]
    async fn subscribing_returns_the_stored_setting() {
        let f = fixture(Some(true)).await;

        let opened = f
            .session
            .subscribe_bridge_badges(f.room_id.clone())
            .await
            .unwrap();

        assert!(opened.hidden);
    }

    #[tokio::test]
    async fn a_space_without_the_setting_shows_badges() {
        let f = fixture(None).await;

        let opened = f
            .session
            .subscribe_bridge_badges(f.room_id.clone())
            .await
            .unwrap();

        assert!(!opened.hidden);
    }

    #[tokio::test]
    async fn a_synced_change_is_pushed() {
        let mut f = fixture(Some(false)).await;
        let opened = f
            .session
            .subscribe_bridge_badges(f.room_id.clone())
            .await
            .unwrap();

        f.server
            .sync_room(
                &f.client,
                JoinedRoomBuilder::new(&f.room_id).add_state_event(badges_event(2, true)),
            )
            .await;

        assert!(next_hidden(&mut f.events, opened.subscription).await);
    }

    #[tokio::test]
    async fn a_write_is_applied_before_the_echo() {
        let mut f = fixture(Some(false)).await;
        f.server
            .mock_room_send_state()
            .ok(matrix_sdk::ruma::event_id!("$written"))
            .mount()
            .await;
        let opened = f
            .session
            .subscribe_bridge_badges(f.room_id.clone())
            .await
            .unwrap();

        f.session
            .send_state(
                f.room_id.clone(),
                BRIDGE_BADGES_EVENT,
                "",
                &json!({ "hidden": true }),
            )
            .await
            .unwrap();

        assert!(next_hidden(&mut f.events, opened.subscription).await);
    }

    #[tokio::test]
    async fn another_rooms_change_is_ignored() {
        let mut f = fixture(Some(false)).await;
        let opened = f
            .session
            .subscribe_bridge_badges(f.room_id.clone())
            .await
            .unwrap();

        f.session.signal_bridge_badges(BridgeBadgesSignal::Set {
            room_id: room_id!("!other:example.org").to_owned(),
            hidden: true,
        });
        tokio::time::sleep(Duration::from_millis(200)).await;

        assert!(no_more_pushes(&mut f.events));
        assert!(!opened.hidden);
    }

    #[tokio::test]
    async fn a_change_right_after_subscribing_is_not_lost() {
        let mut f = fixture(Some(false)).await;
        let opened = f
            .session
            .subscribe_bridge_badges(f.room_id.clone())
            .await
            .unwrap();
        f.session.signal_bridge_badges(BridgeBadgesSignal::Set {
            room_id: f.room_id.clone(),
            hidden: true,
        });

        assert!(next_hidden(&mut f.events, opened.subscription).await);
    }

    #[tokio::test]
    async fn unsubscribing_stops_the_events() {
        let mut f = fixture(Some(false)).await;
        let opened = f
            .session
            .subscribe_bridge_badges(f.room_id.clone())
            .await
            .unwrap();

        UnsubscribeParams {
            subscription: opened.subscription,
        }
        .run(&f.session)
        .await
        .unwrap();
        f.session.signal_bridge_badges(BridgeBadgesSignal::Set {
            room_id: f.room_id.clone(),
            hidden: true,
        });
        tokio::time::sleep(Duration::from_millis(200)).await;

        assert!(no_more_pushes(&mut f.events));
        assert!(f.session.state().subscriptions.lock().is_empty());
    }
}
