
use matrix_sdk::ruma::{OwnedEventId, OwnedRoomId};

use super::SessionHandler;
use crate::SignedIn;
use crate::calendar::CalendarAnswer;
use crate::protocol::{CalendarView, RpcError, RsvpStatusView};

domain! {
    entries,
    save_event,
    answer_event,
}

#[sable_macros::wire(params)]
pub struct EntriesParams {
    pub room_id: OwnedRoomId,
}

impl SessionHandler for EntriesParams {
    type Ok = CalendarView;

    async fn run(self, session: &SignedIn) -> Result<CalendarView, RpcError> {
        session.calendar_entries(&self.room_id).await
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
        let answer = CalendarAnswer {
            calendar_event_id: self.calendar_event_id,
            uid: self.uid,
            recurrence_id: self.recurrence_id,
            status: self.status,
        };
        session.answer_calendar_event(&self.room_id, &answer).await
    }
}
