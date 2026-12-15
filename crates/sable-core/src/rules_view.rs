//! The rules in force for a room as a view the core keeps current and pushes to the
//! frontend, with an acceptance applied before the account data echo comes back.

use matrix_sdk::ruma::OwnedRoomId;
use matrix_sdk_ui::sync_service::State as SyncState;
use tokio::sync::broadcast::{self, error::RecvError};

use crate::SignedIn;
use crate::api::room_state::SubscribeRulesOk;
use crate::protocol::{CoreEvent, RoomRulesView, RpcError, SubscriptionId};
use crate::view_task::{Deadline, RELOAD_DELAY};

#[derive(Debug, Clone)]
pub(crate) enum RulesSignal {
    /// Rules or an acceptance of `room_id` changed.
    Changed {
        room_id: OwnedRoomId,
    },
    Accepted {
        room_id: OwnedRoomId,
        version: i64,
    },
}

impl SignedIn {
    pub(crate) fn signal_rules(&self, signal: RulesSignal) {
        let _ = self.state().rules_signals.send(signal);
    }

    /// Listening starts before the rules are read, so a change during the read is
    /// applied on top of them rather than lost.
    pub(crate) async fn subscribe_rules(
        &self,
        room_id: OwnedRoomId,
    ) -> Result<SubscribeRulesOk, RpcError> {
        let signals = self.state().rules_signals.subscribe();
        let subscription = self.core().allocate_subscription();
        let read = self.room_rules(&room_id).await;
        let failed = read.is_err();
        let rules = read.unwrap_or_else(|error| {
            tracing::debug!(?error, "rules unavailable");
            None
        });

        self.register_view(subscription, |session| {
            let room_id = room_id.clone();
            let rules = rules.clone();
            async move {
                run(&session, room_id, subscription, signals, rules, failed).await;
            }
        })?;
        Ok(SubscribeRulesOk {
            subscription,
            rules,
        })
    }
}

async fn run(
    session: &SignedIn,
    room_id: OwnedRoomId,
    subscription: SubscriptionId,
    mut signals: broadcast::Receiver<RulesSignal>,
    mut rules: Option<RoomRulesView>,
    mut failed: bool,
) {
    let mut sync = session.sync_service().state();
    let mut reload_at = Deadline::default();

    loop {
        tokio::select! {
            signal = signals.recv() => match signal {
                Ok(RulesSignal::Changed { room_id: room }) => {
                    let source = rules.as_ref().map(|rules| &rules.source_room_id);
                    if room == room_id || source == Some(&room) {
                        reload_at.request(RELOAD_DELAY);
                    }
                }
                Ok(RulesSignal::Accepted { room_id: source, version }) => {
                    if let Some(current) = rules.as_mut()
                        && current.source_room_id == source
                        && !current.accepted
                        && version >= current.version
                    {
                        current.accepted = true;
                        session.emit_if_current(CoreEvent::RoomRulesView {
                            subscription,
                            rules: rules.clone(),
                        });
                    }
                }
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
                match session.room_rules(&room_id).await {
                    Ok(next) => {
                        failed = false;
                        if next != rules {
                            rules = next;
                            session.emit_if_current(CoreEvent::RoomRulesView {
                                subscription,
                                rules: rules.clone(),
                            });
                        }
                    }
                    Err(error) => {
                        failed = true;
                        tracing::debug!(?error, "rules unavailable");
                    }
                }
            }
        }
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
    use serde_json::{Value, json};
    use tokio::sync::mpsc::UnboundedReceiver;

    use super::*;
    use crate::Core;
    use crate::api::SessionHandler;
    use crate::api::timeline::UnsubscribeParams;
    use crate::room_rules::{ACCEPTED_EVENTS, RULES_EVENTS};

    fn raw<T>(event: &Value) -> Raw<T> {
        Raw::new(event).unwrap().cast_unchecked()
    }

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
        let (core, events) = crate::test_support::signed_in_core(&server, client.clone()).await;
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
        tokio::time::timeout(Duration::from_secs(10), async {
            loop {
                match events.recv().await.expect("core events closed") {
                    CoreEvent::RoomRulesView {
                        subscription: id,
                        rules,
                    } if id == subscription => return rules,
                    _ => {}
                }
            }
        })
        .await
        .expect("no rules push")
    }

    fn no_more_pushes(events: &mut UnboundedReceiver<CoreEvent>) -> bool {
        std::iter::from_fn(|| events.try_recv().ok())
            .all(|event| !matches!(event, CoreEvent::RoomRulesView { .. }))
    }

    #[tokio::test]
    async fn subscribing_returns_the_rules_in_force() {
        let f = fixture().await;

        let opened = f.session.subscribe_rules(f.room_id.clone()).await.unwrap();

        let rules = opened.rules.unwrap();
        assert_eq!(rules.version, 2);
        assert!(!rules.accepted);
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

        f.session.signal_rules(RulesSignal::Accepted {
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
        f.session.signal_rules(RulesSignal::Accepted {
            room_id: f.room_id.clone(),
            version: 2,
        });

        let rules = next_rules(&mut f.events, opened.subscription)
            .await
            .unwrap();
        assert!(rules.accepted);
    }

    #[tokio::test]
    async fn unsubscribing_stops_the_events() {
        let mut f = fixture().await;
        let opened = f.session.subscribe_rules(f.room_id.clone()).await.unwrap();

        UnsubscribeParams {
            subscription: opened.subscription,
        }
        .run(&f.session)
        .await
        .unwrap();
        f.session.signal_rules(RulesSignal::Accepted {
            room_id: f.room_id.clone(),
            version: 2,
        });
        tokio::time::sleep(Duration::from_millis(200)).await;

        assert!(no_more_pushes(&mut f.events));
        assert!(f.session.state().subscriptions.lock().is_empty());
    }
}
