
use matrix_sdk::ruma::{OwnedEventId, OwnedRoomId};


use super::SessionHandler;
use crate::SignedIn;
use crate::protocol::RpcError;

pub use crate::calendar::AnswerEventParams;
pub use crate::calendar_view::SubscribeOk;

domain! {
    subscribe,
    save_event,
    answer_event,
}

/// Closed with `timeline.unsubscribe`.
#[sable_macros::wire(params)]
pub struct SubscribeParams {
    pub room_id: OwnedRoomId,
}

impl SessionHandler for SubscribeParams {
    type Ok = SubscribeOk;

    async fn run(self, session: &SignedIn) -> Result<SubscribeOk, RpcError> {
        session.subscribe_calendar(self.room_id).await
    }
}

#[sable_macros::wire(params)]
pub struct SaveEventParams {
    pub room_id: OwnedRoomId,
    pub event: serde_json::Value,
    #[serde(default)]
    pub replaces: Option<OwnedEventId>,
}

impl SessionHandler for SaveEventParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        session.save_calendar_event(&self.room_id, self.event, self.replaces)
            .await
    }
}

impl SessionHandler for AnswerEventParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        session.answer_calendar_event(&self).await
    }
}
