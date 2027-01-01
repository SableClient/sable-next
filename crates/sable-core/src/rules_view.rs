//! The rules in force for a room as a view the core keeps current and pushes to the
//! frontend, with an acceptance applied before the account data echo comes back.

use matrix_sdk::ruma::OwnedRoomId;
use serde::Serialize;

use crate::SignedIn;
use crate::protocol::{CoreEvent, RoomRulesView, RpcError, SubscriptionId};
use crate::view_task::{Change, Next, View, try_load};

/// Later changes arrive as `room_rules_view` events for `subscription`.
#[derive(Debug, Serialize)]
#[sable_macros::wire(inline)]
pub struct SubscribeRulesOk {
    pub subscription: SubscriptionId,
    pub rules: Option<RoomRulesView>,
    pub failed: bool,
}

#[derive(Debug, Clone)]
pub(crate) enum RulesSignal {
    /// The rules of a room, or an acceptance of them, changed.
    Changed,
    Accepted {
        room_id: OwnedRoomId,
        version: i64,
    },
}

struct Rules {
    room_id: OwnedRoomId,
    latest: Option<RoomRulesView>,
    failed: bool,
}

impl View for Rules {
    type Signal = RulesSignal;
    type Shown = (Option<RoomRulesView>, bool);

    fn change(&mut self, change: Change<RulesSignal>) -> Next {
        match change {
            Change::Signal(RulesSignal::Accepted { room_id, version }) => {
                if let Some(rules) = &mut self.latest
                    && rules.source_room_id == room_id
                    && version >= rules.version
                {
                    rules.accepted = true;
                }
                Next::Send
            }
            Change::Signal(RulesSignal::Changed) | Change::Missed | Change::Online => Next::Load,
        }
    }

    async fn load(&mut self, session: &SignedIn) -> Result<(), RpcError> {
        let read = session.room_rules(&self.room_id).await;
        self.failed = read.is_err();
        self.latest = read?;
        Ok(())
    }

    fn shown(&self) -> Self::Shown {
        (self.latest.clone(), self.failed)
    }

    fn event(subscription: SubscriptionId, (rules, failed): Self::Shown) -> CoreEvent {
        CoreEvent::RoomRulesView {
            subscription,
            rules,
            failed,
        }
    }
}

impl SignedIn {
    /// Listening starts before the rules are read, so a change during the read is
    /// applied on top of them rather than lost.
    pub(crate) async fn subscribe_rules(
        &self,
        room_id: OwnedRoomId,
    ) -> Result<SubscribeRulesOk, RpcError> {
        let signals = self.signals::<RulesSignal>();
        let mut view = Rules {
            room_id,
            latest: None,
            failed: false,
        };
        let failed = !try_load(&mut view, self).await;
        let (subscription, (rules, failed)) = self.follow_view(signals, view, failed)?;
        Ok(SubscribeRulesOk {
            subscription,
            rules,
            failed,
        })
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use matrix_sdk::ruma::events::{AnyRoomAccountDataEvent, AnySyncStateEvent};
    use matrix_sdk::ruma::serde::Raw;
    use matrix_sdk::ruma::{OwnedRoomId, room_id};
    use matrix_sdk::test_utils::mocks::MatrixMockServer;
    use matrix_sdk_test::JoinedRoomBuilder;
    use serde_json::json;
    use tokio::sync::mpsc::UnboundedReceiver;

    use wiremock::ResponseTemplate;

    use super::*;
    use crate::Core;

    use crate::room_rules::ACCEPTED_EVENTS;
    use crate::test_support::{get_match, next_event, raw, signed_in_core};
    use crate::view::RULES_EVENTS;

    fn rules_event(version: i64, body: &str) -> Raw<AnySyncStateEvent> {
        raw(&json!({
            "type": RULES_EVENTS[0],
            "state_key": "",
            "sender": "@admin:example.org",
            "event_id": format!("$rules{version}"),
            "origin_server_ts": 1,
            "content": {
                "rules": { "m.text": [{ "body": body }] },
                "version": version,
                "require_acceptance": true,
            },
        }))
    }

    fn accepted_event(version: i64) -> Raw<AnyRoomAccountDataEvent> {
        raw(&json!({
            "type": ACCEPTED_EVENTS[0],
            "content": { "last_accepted_version": version },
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

    async fn fixture() -> Fixture {
        let server = MatrixMockServer::new().await;
        let room_id = room_id!("!room:example.org").to_owned();
        let client = server.client_builder().build().await;
        let (core, events) = signed_in_core(&server, client.clone()).await;
        let session = core.signed_in().unwrap();
        session.watch_room_rules();
        server
            .sync_room(
                &client,
                JoinedRoomBuilder::new(&room_id).add_state_event(rules_event(2, "Be kind")),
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

    async fn next_rules(
        events: &mut UnboundedReceiver<CoreEvent>,
        subscription: SubscriptionId,
    ) -> Option<RoomRulesView> {
        next_event(events, |event| match event {
            CoreEvent::RoomRulesView {
                subscription: id,
                rules,
                ..
            } if id == subscription => Some(rules),
            _ => None,
        })
        .await
    }

    fn no_more_pushes(events: &mut UnboundedReceiver<CoreEvent>) -> bool {
        std::iter::from_fn(|| events.try_recv().ok())
            .all(|event| !matches!(event, CoreEvent::RoomRulesView { .. }))
    }

    #[tokio::test]
    async fn synced_new_rules_are_pushed() {
        let mut f = fixture().await;
        let opened = f.session.subscribe_rules(f.room_id.clone()).await.unwrap();

        f.server
            .sync_room(
                &f.client,
                JoinedRoomBuilder::new(&f.room_id).add_state_event(rules_event(3, "Be kinder")),
            )
            .await;

        let rules = next_rules(&mut f.events, opened.subscription)
            .await
            .unwrap();
        assert_eq!(rules.version, 3);
    }

    #[tokio::test]
    async fn an_acceptance_from_another_device_is_pushed() {
        let mut f = fixture().await;
        let opened = f.session.subscribe_rules(f.room_id.clone()).await.unwrap();

        f.server
            .sync_room(
                &f.client,
                JoinedRoomBuilder::new(&f.room_id).add_account_data(accepted_event(2)),
            )
            .await;

        let rules = next_rules(&mut f.events, opened.subscription)
            .await
            .unwrap();
        assert!(rules.accepted);
    }

    #[tokio::test]
    async fn accepting_is_applied_before_the_echo() {
        let mut f = fixture().await;
        f.server
            .mock_set_room_account_data(ACCEPTED_EVENTS[0].into())
            .ok()
            .expect(1)
            .mount()
            .await;
        let opened = f.session.subscribe_rules(f.room_id.clone()).await.unwrap();

        f.session
            .accept_room_rules(f.room_id.clone(), 2)
            .await
            .unwrap();

        let rules = next_rules(&mut f.events, opened.subscription)
            .await
            .unwrap();
        assert!(rules.accepted);
        assert_eq!(rules.version, 2);
    }

    #[tokio::test]
    async fn an_acceptance_of_an_older_version_changes_nothing() {
        let mut f = fixture().await;
        let opened = f.session.subscribe_rules(f.room_id.clone()).await.unwrap();

        f.session.signal(RulesSignal::Accepted {
            room_id: f.room_id.clone(),
            version: 1,
        });
        tokio::time::sleep(Duration::from_millis(200)).await;

        assert!(no_more_pushes(&mut f.events));
        assert!(!opened.rules.unwrap().accepted);
    }

    #[tokio::test]
    async fn a_change_right_after_subscribing_is_not_lost() {
        let mut f = fixture().await;
        let opened = f.session.subscribe_rules(f.room_id.clone()).await.unwrap();
        f.session.signal(RulesSignal::Accepted {
            room_id: f.room_id.clone(),
            version: 2,
        });

        let rules = next_rules(&mut f.events, opened.subscription)
            .await
            .unwrap();
        assert!(rules.accepted);
    }

    #[tokio::test]
    async fn a_failed_read_is_reported_until_one_works() {
        let mut f = fixture().await;
        let room_id = room_id!("!other:example.org").to_owned();
        f.server.sync_joined_room(&f.client, &room_id).await;
        get_match(&f.server, "/state/")
            .with(ResponseTemplate::new(502))
            .await;

        let opened = f.session.subscribe_rules(room_id.clone()).await.unwrap();
        assert!(opened.failed);
        assert_eq!(opened.rules, None);

        f.server
            .sync_room(
                &f.client,
                JoinedRoomBuilder::new(&room_id).add_state_event(rules_event(1, "Be kind")),
            )
            .await;
        let (rules, failed) = next_event(&mut f.events, |event| match event {
            CoreEvent::RoomRulesView {
                subscription,
                rules,
                failed,
            } if subscription == opened.subscription => Some((rules, failed)),
            _ => None,
        })
        .await;
        assert_eq!(rules.unwrap().version, 1);
        assert!(!failed);
    }

    #[tokio::test]
    async fn rules_given_to_an_empty_source_are_pushed() {
        let mut f = fixture().await;
        let space_id = room_id!("!space:example.org").to_owned();
        let source_id = room_id!("!source:example.org").to_owned();
        f.server.sync_joined_room(&f.client, &source_id).await;
        let mut delegating = serde_json::to_value(rules_event(1, "")).unwrap();
        delegating["content"] = json!({ "delegate_to": { "room": source_id } });
        f.server
            .sync_room(
                &f.client,
                JoinedRoomBuilder::new(&space_id).add_state_event(raw(&delegating)),
            )
            .await;
        get_match(&f.server, "/state/")
            .refuse(404, "M_NOT_FOUND")
            .await;
        let opened = f.session.subscribe_rules(space_id).await.unwrap();
        assert_eq!(opened.rules, None);

        f.server
            .sync_room(
                &f.client,
                JoinedRoomBuilder::new(&source_id).add_state_event(rules_event(1, "Be kind")),
            )
            .await;

        let rules = next_rules(&mut f.events, opened.subscription)
            .await
            .unwrap();
        assert_eq!(rules.source_room_id, source_id);
    }

    #[tokio::test]
    async fn the_rules_of_a_source_joined_later_replace_the_copy() {
        let mut f = fixture().await;
        let source_id = room_id!("!source:example.org").to_owned();
        let mut copy = serde_json::to_value(rules_event(2, "Copied")).unwrap();
        copy["content"]["delegate_to"] = json!({ "room": source_id });
        f.server
            .sync_room(
                &f.client,
                JoinedRoomBuilder::new(&f.room_id).add_state_event(raw(&copy)),
            )
            .await;
        let opened = f.session.subscribe_rules(f.room_id.clone()).await.unwrap();
        assert_eq!(opened.rules.unwrap().source_room_id, f.room_id);

        f.server
            .sync_room(
                &f.client,
                JoinedRoomBuilder::new(&source_id).add_state_event(rules_event(3, "Be kind")),
            )
            .await;

        let rules = next_rules(&mut f.events, opened.subscription)
            .await
            .unwrap();
        assert_eq!(rules.source_room_id, source_id);
    }
}
