//! A room's calendar. What this device sends shows before its sync echo.

use matrix_sdk::ruma::{OwnedEventId, OwnedRoomId};
use serde::Serialize;
use serde_json::Value;

use crate::SignedIn;
use crate::calendar::RoomCalendar;
use crate::protocol::{CalendarView, CoreEvent, RpcError, SubscriptionId};
use crate::view_task::{Change, Next, View, try_load};

/// Later changes arrive as `calendar_view` events for `subscription`.
#[derive(Debug, Serialize)]
#[sable_macros::wire(inline)]
pub struct SubscribeOk {
    pub subscription: SubscriptionId,
    pub calendar: Option<CalendarView>,
    pub failed: bool,
}

#[derive(Debug, Clone)]
pub(crate) enum CalendarSignal {
    Changed {
        room_id: OwnedRoomId,
    },
    Sent {
        room_id: OwnedRoomId,
        event: Value,
    },
    Redacted {
        room_id: OwnedRoomId,
        event_id: OwnedEventId,
    },
}

struct Calendar {
    room_id: OwnedRoomId,
    latest: Option<RoomCalendar>,
    failed: bool,
}

impl View for Calendar {
    type Signal = CalendarSignal;
    type Shown = (Option<CalendarView>, bool);

    fn change(&mut self, change: Change<CalendarSignal>) -> Next {
        match change {
            Change::Signal(CalendarSignal::Changed { room_id }) if room_id == self.room_id => {
                Next::Load
            }
            Change::Signal(CalendarSignal::Sent { room_id, event }) if room_id == self.room_id => {
                if let Some(calendar) = &mut self.latest {
                    calendar.add_sent(event);
                }
                Next::Send
            }
            Change::Signal(CalendarSignal::Redacted { room_id, event_id })
                if room_id == self.room_id =>
            {
                if let Some(calendar) = &mut self.latest {
                    calendar.remove(event_id.as_str());
                }
                Next::Send
            }
            Change::Signal(_) => Next::Keep,
            Change::Missed | Change::Online => Next::Load,
        }
    }

    async fn load(&mut self, session: &SignedIn) -> Result<(), RpcError> {
        let read = session.read_calendar(&self.room_id).await;
        self.failed = read.is_err();
        self.latest = Some(read?);
        Ok(())
    }

    fn shown(&self) -> Self::Shown {
        (self.latest.as_ref().map(RoomCalendar::view), self.failed)
    }

    fn event(subscription: SubscriptionId, (calendar, failed): Self::Shown) -> CoreEvent {
        CoreEvent::CalendarView {
            subscription,
            calendar,
            failed,
        }
    }
}

impl SignedIn {
    pub(crate) async fn subscribe_calendar(
        &self,
        room_id: OwnedRoomId,
    ) -> Result<SubscribeOk, RpcError> {
        let signals = self.signals::<CalendarSignal>();
        let mut view = Calendar {
            room_id,
            latest: None,
            failed: false,
        };
        let failed = !try_load(&mut view, self).await;
        let (subscription, (calendar, failed)) = self.follow_view(signals, view, failed)?;
        Ok(SubscribeOk {
            subscription,
            calendar,
            failed,
        })
    }
}

#[cfg(test)]
mod tests {
    use matrix_sdk::ruma::events::{AnySyncStateEvent, AnySyncTimelineEvent, AnyTimelineEvent};

    use matrix_sdk::ruma::{RoomId, event_id, room_id};
    use matrix_sdk::test_utils::mocks::{MatrixMockServer, RoomMessagesResponseTemplate};
    use matrix_sdk_test::JoinedRoomBuilder;
    use serde_json::json;
    use tokio::sync::mpsc::UnboundedReceiver;

    use super::*;
    use crate::Core;
    use crate::api::calendar::SaveEventParams;
    use crate::calendar::AnswerEventParams;
    use crate::protocol::CALENDAR_ROOM_TYPE;
    use crate::protocol::RsvpStatusView;
    use crate::test_support::{next_event, raw};

    fn entry(event_id: &str, uid: &str) -> Value {
        json!({
            "type": "chat.commet.calendar_events", "event_id": event_id,
            "sender": "@ana:example.org", "origin_server_ts": 1,
            "room_id": "!calendar:example.org",
            "content": {
                "format": "chat.commet.calendar.event.rfc8984",
                "events": [{ "event": { "uid": uid, "start": "2026-10-01T20:00:00" } }]
            }
        })
    }

    struct Fixture {
        server: MatrixMockServer,
        client: matrix_sdk::Client,
        room_id: OwnedRoomId,
        session: SignedIn,
        events: UnboundedReceiver<CoreEvent>,
        core: std::sync::Arc<Core>,
    }

    async fn fixture() -> Fixture {
        let server = MatrixMockServer::new().await;
        let client = server.client_builder().build().await;
        let room_id = room_id!("!calendar:example.org").to_owned();
        let (core, events) = crate::test_support::signed_in_core(&server, client.clone()).await;
        let session = core.signed_in().unwrap();
        session.watch_calendars();
        server
            .sync_room(
                &client,
                JoinedRoomBuilder::new(&room_id).add_state_bulk([
                    raw::<AnySyncStateEvent>(&json!({
                        "type": "m.room.create", "state_key": "", "event_id": "$create",
                        "sender": "@ana:example.org", "origin_server_ts": 0,
                        "content": { "room_version": "11", "type": CALENDAR_ROOM_TYPE }
                    })),
                    raw(&json!({
                        "type": "chat.commet.calendars", "state_key": "", "event_id": "$state",
                        "sender": "@ana:example.org", "origin_server_ts": 0,
                        "content": { "calendars": ["$calendar"] }
                    })),
                ]),
            )
            .await;
        server.mock_room_state_encryption().plain().mount().await;
        Fixture {
            server,
            client,
            room_id,
            session,
            events,
            core,
        }
    }

    async fn serve(f: &Fixture, events: &[Value]) {
        f.server
            .mock_room_messages()
            .ok(RoomMessagesResponseTemplate::default().events(
                events
                    .iter()
                    .map(raw::<AnyTimelineEvent>)
                    .collect::<Vec<_>>(),
            ))
            .mock_once()
            .mount()
            .await;
    }

    async fn next_calendar(
        events: &mut UnboundedReceiver<CoreEvent>,
        opened: &SubscribeOk,
    ) -> (Option<CalendarView>, bool) {
        next_event(events, |event| match event {
            CoreEvent::CalendarView {
                subscription,
                calendar,
                failed,
            } if subscription == opened.subscription => Some((calendar, failed)),
            _ => None,
        })
        .await
    }

    fn ids(calendar: Option<&CalendarView>) -> Vec<&str> {
        calendar
            .unwrap()
            .entries
            .iter()
            .map(|entry| entry.event_id.as_str())
            .collect()
    }

    #[tokio::test]
    async fn a_synced_entry_is_pushed() {
        let mut f = fixture().await;
        serve(&f, &[entry("$a", "raid")]).await;
        let opened = f
            .session
            .subscribe_calendar(f.room_id.clone())
            .await
            .unwrap();
        assert_eq!(ids(opened.calendar.as_ref()), ["$a"]);

        serve(&f, &[entry("$b", "picnic"), entry("$a", "raid")]).await;
        f.server
            .sync_room(
                &f.client,
                JoinedRoomBuilder::new(&f.room_id)
                    .add_timeline_event(raw::<AnySyncTimelineEvent>(&entry("$b", "picnic"))),
            )
            .await;

        let (calendar, failed) = next_calendar(&mut f.events, &opened).await;
        assert_eq!(ids(calendar.as_ref()), ["$b", "$a"]);
        assert!(!failed);
    }

    #[test]
    fn an_entry_sent_in_another_room_is_left_out() {
        let sent = |room_id: &RoomId, event_id: &str| {
            Change::Signal(CalendarSignal::Sent {
                room_id: room_id.to_owned(),
                event: entry(event_id, event_id),
            })
        };
        let mut view = Calendar {
            room_id: room_id!("!calendar:example.org").to_owned(),
            latest: Some(RoomCalendar::default()),
            failed: false,
        };

        view.change(sent(room_id!("!other:example.org"), "$other"));
        view.change(sent(room_id!("!calendar:example.org"), "$own"));

        assert_eq!(ids(view.shown().0.as_ref()), ["$own"]);
    }

    #[tokio::test]
    async fn an_answer_is_shown_before_its_echo() {
        let mut f = fixture().await;
        serve(&f, &[entry("$a", "raid")]).await;
        let opened = f
            .session
            .subscribe_calendar(f.room_id.clone())
            .await
            .unwrap();
        f.server
            .mock_room_send()
            .ok(event_id!("$answer"))
            .mount()
            .await;

        f.core
            .run(AnswerEventParams {
                room_id: f.room_id.clone(),
                calendar_event_id: event_id!("$a").to_owned(),
                uid: "raid".to_owned(),
                recurrence_id: None,
                status: RsvpStatusView::Accepted,
            })
            .await
            .unwrap();

        let (calendar, _) = next_calendar(&mut f.events, &opened).await;
        let rsvps = calendar.unwrap().rsvps;
        assert_eq!(rsvps.len(), 1);
        assert_eq!(rsvps[0].status, "accepted");
        assert_eq!(rsvps[0].calendar_event_id, "$a");
        assert_eq!(rsvps[0].sender, f.client.user_id().unwrap().as_str());
    }

    #[tokio::test]
    async fn an_edit_replaces_the_entry_before_its_echo() {
        let mut f = fixture().await;
        serve(&f, &[entry("$a", "raid")]).await;
        let opened = f
            .session
            .subscribe_calendar(f.room_id.clone())
            .await
            .unwrap();
        f.server
            .mock_room_send()
            .ok(event_id!("$edited"))
            .mount()
            .await;
        f.server
            .mock_room_redact()
            .ok(event_id!("$redaction"))
            .mount()
            .await;

        f.core
            .run(SaveEventParams {
                room_id: f.room_id.clone(),
                event: json!({ "uid": "raid", "start": "2026-10-02T20:00:00" }),
                replaces: Some(event_id!("$a").to_owned()),
            })
            .await
            .unwrap();

        let (calendar, _) = next_calendar(&mut f.events, &opened).await;
        assert_eq!(ids(calendar.as_ref()), ["$edited"]);
    }

    #[tokio::test]
    async fn a_deleted_entry_goes_before_its_echo() {
        let mut f = fixture().await;
        serve(&f, &[entry("$b", "picnic"), entry("$a", "raid")]).await;
        let opened = f
            .session
            .subscribe_calendar(f.room_id.clone())
            .await
            .unwrap();
        f.session.signal(CalendarSignal::Redacted {
            room_id: room_id!("!other:example.org").to_owned(),
            event_id: event_id!("$b").to_owned(),
        });
        f.server
            .mock_room_redact()
            .ok(event_id!("$redaction"))
            .mount()
            .await;

        f.core
            .run(crate::api::messages::RedactParams {
                room_id: f.room_id.clone(),
                event_id: event_id!("$a").to_owned(),
                reason: None,
                thread_root: None,
            })
            .await
            .unwrap();

        let (calendar, _) = next_calendar(&mut f.events, &opened).await;
        assert_eq!(ids(calendar.as_ref()), ["$b"]);
    }

    #[tokio::test]
    async fn a_failed_read_is_reported_until_one_works() {
        let mut f = fixture().await;
        let opened = f
            .session
            .subscribe_calendar(f.room_id.clone())
            .await
            .unwrap();
        assert!(opened.failed);
        assert_eq!(opened.calendar, None);

        serve(&f, &[entry("$a", "raid")]).await;
        f.session.signal(CalendarSignal::Changed {
            room_id: f.room_id.clone(),
        });

        let (calendar, failed) = next_calendar(&mut f.events, &opened).await;
        assert_eq!(ids(calendar.as_ref()), ["$a"]);
        assert!(!failed);
    }
}
