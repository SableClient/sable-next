
use matrix_sdk::ruma::{OwnedEventId, OwnedRoomId};

use serde::Serialize;

use super::SessionHandler;
use crate::SignedIn;
use crate::protocol::{CalendarView, RpcError, RsvpStatusView, SubscriptionId};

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

/// Later changes arrive as `calendar_view` events for `subscription`.
#[derive(Debug, Serialize)]
#[sable_macros::wire(inline)]
pub struct SubscribeOk {
    pub subscription: SubscriptionId,
    pub calendar: Option<CalendarView>,
    pub failed: bool,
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

/// `recurrence_id` picks one occurrence of a repeating event.
#[sable_macros::wire(params)]
pub struct AnswerEventParams {
    pub room_id: OwnedRoomId,
    pub calendar_event_id: OwnedEventId,
    pub uid: String,
    #[serde(default)]
    pub recurrence_id: Option<String>,
    pub status: RsvpStatusView,
}

impl SessionHandler for AnswerEventParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        session.answer_calendar_event(&self).await
    }
}
