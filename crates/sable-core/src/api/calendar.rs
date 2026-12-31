use matrix_sdk::ruma::{OwnedEventId, OwnedRoomId};
use sable_macros::rpc;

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
#[rpc]
async fn subscribe(session: &SignedIn, room_id: OwnedRoomId) -> Result<SubscribeOk, RpcError> {
    session.subscribe_calendar(room_id).await
}

#[rpc]
async fn save_event(
    session: &SignedIn,
    room_id: OwnedRoomId,
    event: serde_json::Value,
    #[serde(default)] replaces: Option<OwnedEventId>,
) -> Result<(), RpcError> {
    session.save_calendar_event(&room_id, event, replaces).await
}

#[rpc]
async fn answer_event(session: &SignedIn, params: AnswerEventParams) -> Result<(), RpcError> {
    session.answer_calendar_event(&params).await
}
