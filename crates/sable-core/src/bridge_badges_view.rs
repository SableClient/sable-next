//! Whether a space hides bridge badges for everyone, as a view the core keeps current
//! and pushes to the frontend.

use matrix_sdk::ruma::OwnedRoomId;
use serde_json::Value;

use crate::SignedIn;
use crate::api::room_state::SubscribeBridgeBadgesOk;
use crate::protocol::{CoreEvent, RpcError, SubscriptionId};
use crate::view_task::{Change, Next, View, try_load};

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

struct BridgeBadges {
    room_id: OwnedRoomId,
    hidden: bool,
}

impl View for BridgeBadges {
    type Signal = BridgeBadgesSignal;
    type Shown = bool;

    fn change(&mut self, change: Change<BridgeBadgesSignal>) -> Next {
        match change {
            Change::Signal(BridgeBadgesSignal::Changed { room_id }) if room_id == self.room_id => {
                Next::Load
            }
            Change::Signal(BridgeBadgesSignal::Set { room_id, hidden })
                if room_id == self.room_id =>
            {
                self.hidden = hidden;
                Next::Send
            }
            Change::Signal(_) => Next::Keep,
            Change::Missed | Change::Online => Next::Load,
        }
    }

    async fn load(&mut self, session: &SignedIn) -> Result<(), RpcError> {
        self.hidden = session.space_hides_badges(&self.room_id).await?;
        Ok(())
    }

    fn shown(&self) -> bool {
        self.hidden
    }

    fn event(subscription: SubscriptionId, hidden: bool) -> CoreEvent {
        CoreEvent::SpaceBridgeBadgesView {
            subscription,
            hidden,
        }
    }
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
        let mut view = BridgeBadges {
            room_id,
            hidden: false,
        };
        let failed = !try_load(&mut view, self).await;
        let (subscription, hidden) = self.follow_view(signals, view, failed)?;
        Ok(SubscribeBridgeBadgesOk {
            subscription,
            hidden,
        })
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
}
