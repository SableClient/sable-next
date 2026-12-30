use std::collections::HashSet;

use matrix_sdk::ruma::events::AnyTimelineEvent;
use matrix_sdk::ruma::serde::Raw;
use matrix_sdk::ruma::{OwnedEventId, OwnedRoomId, OwnedUserId, RoomId, UserId};
use sable_sql::statement;

use super::{Result, RoomTx, Store, text};

impl Store {
    pub(in crate::search) async fn newest_event(
        &self,
        room_id: &RoomId,
    ) -> Result<Option<OwnedEventId>> {
        let rows = self
            .rows(statement!(
                "SELECT event_id FROM doc WHERE room_id = ?1 ORDER BY ts DESC, id DESC LIMIT 1",
                room_id.as_str()
            ))
            .await?;
        Ok(rows
            .first()
            .and_then(|row| OwnedEventId::try_from(text(row, 0)?).ok()))
    }
}

/// Messages of one sender that a ban or kick with `redact_events` removed:
/// those after the sender's previous member event, up to this one.
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub(in crate::search) struct Removal {
    pub(in crate::search) sender: OwnedUserId,
    pub(in crate::search) after: u64,
    pub(in crate::search) until: u64,
}

impl Removal {
    pub(in crate::search) fn covers(&self, sender: &UserId, ts: u64) -> bool {
        self.sender == sender && ts > self.after && ts <= self.until
    }
}

fn removals_key(room_id: &RoomId) -> String {
    format!("ban-removals:{room_id}")
}

impl Store {
    pub(in crate::search) async fn removals(&self, room_id: &RoomId) -> Result<Vec<Removal>> {
        Ok(self
            .meta(&removals_key(room_id))
            .await?
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default())
    }

    pub(in crate::search) async fn apply_removal(
        &self,
        room_id: &RoomId,
        removal: Removal,
    ) -> Result<()> {
        let mut removals = self.removals(room_id).await?;
        if !removals.contains(&removal) {
            removals.push(removal.clone());
            let json = serde_json::to_vec(&removals)
                .map_err(|error| super::SqlError(error.to_string()))?;
            self.set_meta(&removals_key(room_id), json).await?;
        }
        let (room, sender) = (room_id.as_str(), removal.sender.as_str());
        self.rows(statement!(
            "DELETE FROM doc WHERE room_id = ?1 AND sender = ?2 AND state = 0
             AND ts > ?3 AND ts <= ?4",
            room,
            sender,
            removal.after,
            removal.until
        ))
        .await
        .map(drop)
    }
}

impl Store {
    pub(in crate::search) async fn forget_removals(&self, room_id: &RoomId) -> Result<()> {
        self.remove_meta(&removals_key(room_id)).await
    }
}

pub(in crate::search) struct Undecrypted {
    pub(in crate::search) session_id: String,
    pub(in crate::search) event_id: OwnedEventId,
    pub(in crate::search) ts: u64,
    pub(in crate::search) event: String,
}

impl Store {
    pub(in crate::search) async fn keep_undecrypted(
        &self,
        room_id: &RoomId,
        events: Vec<Undecrypted>,
    ) -> Result<()> {
        if events.is_empty() {
            return Ok(());
        }
        let statements = events
            .into_iter()
            .map(|kept| {
                statement!(
                    "INSERT OR IGNORE INTO undecrypted (room_id, session_id, event_id, ts, event)
                     VALUES (?1, ?2, ?3, ?4, ?5)",
                    room_id.as_str(),
                    kept.session_id,
                    kept.event_id.as_str(),
                    kept.ts,
                    kept.event
                )
            })
            .collect();
        self.run(statements).await.map(drop)
    }

    pub(in crate::search) async fn undecrypted_sessions(
        &self,
    ) -> Result<HashSet<(OwnedRoomId, String)>> {
        let rows = self
            .rows(statement!(
                "SELECT DISTINCT room_id, session_id FROM undecrypted"
            ))
            .await?;
        Ok(rows
            .iter()
            .filter_map(|row| {
                Some((
                    OwnedRoomId::try_from(text(row, 0)?).ok()?,
                    text(row, 1)?.to_owned(),
                ))
            })
            .collect())
    }

    pub(in crate::search) async fn undecrypted(
        &self,
        room_id: &RoomId,
        session_id: &str,
    ) -> Result<Vec<Raw<AnyTimelineEvent>>> {
        let rows = self
            .rows(statement!(
                "SELECT event FROM undecrypted WHERE room_id = ?1 AND session_id = ?2 ORDER BY ts",
                room_id.as_str(),
                session_id
            ))
            .await?;
        Ok(rows
            .iter()
            .filter_map(|row| Raw::from_json_string(text(row, 0)?.to_owned()).ok())
            .collect())
    }

    pub(in crate::search) async fn forget_undecrypted(
        &self,
        room_id: &RoomId,
        session_id: &str,
        event_ids: &[OwnedEventId],
    ) -> Result<()> {
        let statements = event_ids
            .iter()
            .map(|event_id| {
                statement!(
                    "DELETE FROM undecrypted
                     WHERE room_id = ?1 AND session_id = ?2 AND event_id = ?3",
                    room_id.as_str(),
                    session_id,
                    event_id.as_str()
                )
            })
            .collect();
        self.run(statements).await.map(drop)
    }
}

/// The newest version of a calendar event the room has seen, by its uid.
#[derive(serde::Serialize, serde::Deserialize)]
struct CalendarVersion {
    event_id: OwnedEventId,
    ts: u64,
}

impl RoomTx<'_> {
    /// Records `event_id` as the current version of calendar event `uid` and
    /// returns the version it replaces, or `None` when a newer one is known.
    pub(in crate::search) async fn replace_calendar_version(
        &mut self,
        uid: &str,
        event_id: &OwnedEventId,
        ts: u64,
    ) -> Result<Option<Option<OwnedEventId>>> {
        let key = format!("calendar:{}:{uid}", self.room);
        let rows = self
            .read(statement!(
                "SELECT value FROM meta WHERE key = ?1",
                key.as_str()
            ))
            .await?;
        let known: Option<CalendarVersion> = rows
            .first()
            .and_then(|row| row.first()?.as_blob())
            .and_then(|bytes| serde_json::from_slice(bytes).ok());
        if known.as_ref().is_some_and(|known| known.ts > ts) {
            return Ok(None);
        }
        let json = serde_json::to_vec(&CalendarVersion {
            event_id: event_id.clone(),
            ts,
        })
        .map_err(|error| super::SqlError(error.to_string()))?;
        self.queue(statement!(
            "INSERT INTO meta (key, value) VALUES (?1, ?2)
             ON CONFLICT (key) DO UPDATE SET value = excluded.value",
            key,
            json
        ));
        Ok(Some(
            known
                .map(|known| known.event_id)
                .filter(|known| known != event_id),
        ))
    }
}
