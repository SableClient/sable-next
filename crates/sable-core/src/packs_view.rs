//! The image packs usable in a room: first the stored ones, then the server's.

use std::time::Duration;

use matrix_sdk::ruma::OwnedRoomId;
use serde::Serialize;

use crate::SignedIn;
use crate::image_packs::ListOk;
use crate::protocol::{
    CoreEvent, ImagePackView, PacksStateView, RpcCode, RpcError, SubscriptionId,
};
use crate::view_task::{Change, Deadline, Next, View};

/// Later changes arrive as `image_packs_view` events for `subscription`.
#[derive(Debug, Serialize)]
#[sable_macros::wire(inline)]
pub struct SubscribeOk {
    pub subscription: SubscriptionId,
    pub packs: Vec<ImagePackView>,
    pub state: PacksStateView,
}

#[derive(Debug, Clone)]
pub(crate) struct PacksChanged;

struct Packs {
    /// `None` lists the packs of every room.
    room_id: Option<OwnedRoomId>,
    latest: Vec<ImagePackView>,
    state: PacksStateView,
}

impl View for Packs {
    type Signal = PacksChanged;
    type Shown = (Vec<ImagePackView>, PacksStateView);

    fn change(&mut self, _: Change<PacksChanged>) -> Next {
        Next::Load
    }

    async fn load(&mut self, session: &SignedIn) -> Result<(), RpcError> {
        self.state = PacksStateView::Failed;
        let complete = if let Some(room_id) = &self.room_id {
            let ListOk { packs, complete } = session.image_packs(room_id.clone(), false).await?;
            self.latest = packs;
            complete
        } else {
            self.latest = session.all_image_packs().await?;
            true
        };
        if complete {
            self.state = PacksStateView::Loaded;
            Ok(())
        } else {
            self.state = PacksStateView::Incomplete;
            Err(RpcCode::Unavailable.into())
        }
    }

    fn shown(&self) -> Self::Shown {
        (self.latest.clone(), self.state)
    }

    fn event(subscription: SubscriptionId, (packs, state): Self::Shown) -> CoreEvent {
        CoreEvent::ImagePacksView {
            subscription,
            packs,
            state,
        }
    }
}

impl SignedIn {
    pub(crate) async fn subscribe_packs(
        &self,
        room_id: Option<OwnedRoomId>,
    ) -> Result<SubscribeOk, RpcError> {
        let signals = self.signals::<PacksChanged>();
        let packs = match &room_id {
            Some(room_id) => self
                .image_packs(room_id.clone(), true)
                .await
                .map_or_else(|_| Vec::new(), |stored| stored.packs),
            None => Vec::new(),
        };
        let view = Packs {
            room_id,
            latest: packs,
            state: PacksStateView::Stored,
        };
        let (subscription, (packs, state)) =
            self.follow_view_from(signals, view, false, Deadline::at(Duration::ZERO))?;
        Ok(SubscribeOk {
            subscription,
            packs,
            state,
        })
    }
}

#[cfg(test)]
mod tests {
    use matrix_sdk::ruma::room_id;
    use matrix_sdk::test_utils::mocks::MatrixMockServer;
    use matrix_sdk_test::JoinedRoomBuilder;
    use rstest::rstest;
    use serde_json::{Value, json};
    use tokio::sync::mpsc::UnboundedReceiver;
    use wiremock::ResponseTemplate;

    use super::*;
    use crate::Core;
    use crate::image_packs::ROOM_IMAGE_PACK;
    use crate::test_support::{get_match, next_event, raw, signed_in_core};

    fn pack_event(name: &str) -> Value {
        json!({
            "type": ROOM_IMAGE_PACK, "state_key": name, "event_id": format!("${name}"),
            "sender": "@alice:example.org", "origin_server_ts": 1,
            "room_id": "!room:example.org",
            "content": { "images": { name: { "url": format!("mxc://example.org/{name}") } } }
        })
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
        let client = server.client_builder().build().await;
        let room_id = room_id!("!room:example.org").to_owned();
        let (core, events) = signed_in_core(&server, client.clone()).await;
        let session = core.signed_in().unwrap();
        session.watch_image_packs();
        get_match(&server, "/account_data/")
            .refuse(404, "M_NOT_FOUND")
            .await;
        let f = Fixture {
            server,
            client,
            room_id,
            session,
            events,
            _core: core,
        };
        sync_pack(&f, "stored").await;
        f
    }

    async fn sync_pack(f: &Fixture, name: &str) {
        f.server
            .sync_room(
                &f.client,
                JoinedRoomBuilder::new(&f.room_id).add_state_event(raw(&pack_event(name))),
            )
            .await;
    }

    async fn serve_state(f: &Fixture, response: ResponseTemplate) {
        get_match(&f.server, "/rooms/.*/state$")
            .with(response)
            .await;
    }

    async fn next_packs(
        events: &mut UnboundedReceiver<CoreEvent>,
        opened: &SubscribeOk,
    ) -> (Vec<ImagePackView>, PacksStateView) {
        next_event(events, |event| match event {
            CoreEvent::ImagePacksView {
                subscription,
                packs,
                state,
            } if subscription == opened.subscription => Some((packs, state)),
            _ => None,
        })
        .await
    }

    fn ids(packs: &[ImagePackView]) -> Vec<&str> {
        packs.iter().map(|pack| pack.id.as_str()).collect()
    }

    #[tokio::test]
    async fn stored_packs_come_first_then_what_the_server_has() {
        let mut f = fixture().await;
        serve_state(
            &f,
            ResponseTemplate::new(200)
                .set_body_json(json!([pack_event("served"), pack_event("stored")])),
        )
        .await;

        let opened = f
            .session
            .subscribe_packs(Some(f.room_id.clone()))
            .await
            .unwrap();
        assert_eq!(ids(&opened.packs), ["stored"]);
        assert_eq!(opened.state, PacksStateView::Stored);

        let (packs, state) = next_packs(&mut f.events, &opened).await;
        assert_eq!(ids(&packs), ["served", "stored"]);
        assert_eq!(state, PacksStateView::Loaded);
    }

    #[tokio::test]
    async fn a_synced_pack_is_pushed() {
        let mut f = fixture().await;
        serve_state(
            &f,
            ResponseTemplate::new(200).set_body_json(json!([pack_event("stored")])),
        )
        .await;
        let opened = f
            .session
            .subscribe_packs(Some(f.room_id.clone()))
            .await
            .unwrap();
        next_packs(&mut f.events, &opened).await;

        sync_pack(&f, "added").await;

        let (packs, _) = next_packs(&mut f.events, &opened).await;
        assert_eq!(ids(&packs), ["added", "stored"]);
    }

    #[tokio::test]
    async fn stored_packs_stay_when_the_server_refuses() {
        let mut f = fixture().await;
        serve_state(&f, ResponseTemplate::new(403)).await;
        let opened = f
            .session
            .subscribe_packs(Some(f.room_id.clone()))
            .await
            .unwrap();

        let (packs, state) = next_packs(&mut f.events, &opened).await;
        assert_eq!(ids(&packs), ["stored"]);
        assert_eq!(state, PacksStateView::Incomplete);
    }

    #[tokio::test]
    async fn without_a_room_the_packs_of_every_room_are_listed() {
        let mut f = fixture().await;

        let opened = f.session.subscribe_packs(None).await.unwrap();
        assert_eq!(opened.state, PacksStateView::Stored);

        let (packs, state) = next_packs(&mut f.events, &opened).await;
        assert_eq!(ids(&packs), ["stored"]);
        assert_eq!(state, PacksStateView::Loaded);
    }

    #[tokio::test]
    async fn only_pack_events_reload_the_packs() {
        let f = fixture().await;
        let mut signals = f.session.signals::<PacksChanged>();
        let topic = json!({
            "type": "m.room.topic", "state_key": "", "event_id": "$topic",
            "sender": "@alice:example.org", "origin_server_ts": 2,
            "content": { "topic": "cats" }
        });

        f.server
            .sync_room(
                &f.client,
                JoinedRoomBuilder::new(&f.room_id)
                    .add_state_event(raw(&topic))
                    .add_state_event(raw(&pack_event("added"))),
            )
            .await;

        signals.try_recv().unwrap();
        signals.try_recv().unwrap_err();
    }

    #[rstest]
    #[case("im.ponies.user_emotes", true)]
    #[case("im.ponies.emote_rooms", true)]
    #[case("m.image_pack.rooms", true)]
    #[case("m.direct", false)]
    #[tokio::test]
    async fn account_data_that_selects_packs_reloads_them(
        #[case] kind: &str,
        #[case] reloads: bool,
    ) {
        let f = fixture().await;
        let mut signals = f.session.signals::<PacksChanged>();

        f.server
            .mock_sync()
            .ok_and_run(&f.client, |builder| {
                builder.add_custom_global_account_data(json!({ "type": kind, "content": {} }));
            })
            .await;

        assert_eq!(signals.try_recv().is_ok(), reloads);
    }
}
