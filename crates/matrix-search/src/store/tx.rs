use std::collections::{HashMap, HashSet};

use crate::sql::{Rows, Statement, Value, statement};
use ruma_common::{EventId, OwnedEventId, OwnedRoomId, RoomId};
use searchable::indexed_text;

use super::{Store, document_json, int, text};
use crate::document::{Document, adopt_edit};
use crate::exec::{Result, SqlError};

pub(super) fn decode(json: &[u8]) -> Option<Document> {
    serde_json::from_slice(json).ok()
}

fn json_of(row: &[Value], column: usize) -> Option<Document> {
    decode(row.get(column)?.as_blob()?)
}

const PREFETCH_CHUNK: usize = 500;

/// An edit that arrived before the message it changes, as [`RoomTx::queue_edit`] took it.
pub struct PendingEdit {
    pub edit_id: OwnedEventId,
    pub event: Vec<u8>,
}

/// Applies edits to a document and returns the ones that do not count.
pub type ApplyEdits =
    fn(&mut Document, Vec<PendingEdit>, &HashSet<OwnedEventId>) -> Vec<OwnedEventId>;

#[derive(Default)]
struct Ahead {
    rows: HashMap<OwnedEventId, Option<(u64, Document)>>,
    pending_edits: HashMap<OwnedEventId, Rows>,
}

/// One room of the database. Writes wait in the transaction until something
/// reads or it commits, and then go out in one batch with that read.
///
/// Every batch commits on its own. Queue `mark_classified` and
/// `record_redacted` after the last read of an event, so they commit with its
/// writes: committed earlier, a write that then fails would never be retried.
pub struct RoomTx<'store> {
    store: &'store Store,
    pub(super) room: OwnedRoomId,
    queued: Vec<Statement>,
    ahead: Ahead,
    pub redacted: HashSet<OwnedEventId>,
}

impl<'store> RoomTx<'store> {
    pub(super) async fn open(store: &'store Store, room: &RoomId) -> Result<Self> {
        let answers = store
            .run(vec![
                statement!(
                    "INSERT OR IGNORE INTO room (room_id) VALUES (?1)",
                    room.as_str()
                ),
                statement!(
                    "SELECT event_id FROM redacted WHERE room_id = ?1",
                    room.as_str()
                ),
            ])
            .await?;
        let redacted = answers
            .get(1)
            .into_iter()
            .flatten()
            .filter_map(|row| OwnedEventId::try_from(text(row, 0)?).ok())
            .collect();
        Ok(Self {
            store,
            room: room.to_owned(),
            queued: Vec::new(),
            ahead: Ahead::default(),
            redacted,
        })
    }

    pub(super) fn queue(&mut self, statement: Statement) {
        self.queued.push(statement);
    }

    pub(super) async fn read(&mut self, statement: Statement) -> Result<Rows> {
        let mut batch = std::mem::take(&mut self.queued);
        batch.push(statement);
        Ok(self.store.run(batch).await?.pop().unwrap_or_default())
    }

    /// Sends what is still queued.
    pub async fn commit(&mut self) -> Result<()> {
        if self.queued.is_empty() {
            return Ok(());
        }
        let batch = std::mem::take(&mut self.queued);
        self.store.run(batch).await.map(drop)
    }

    pub fn mark_classified(&mut self, event_id: &EventId, ts: u64) {
        self.queue(statement!(
            "INSERT OR IGNORE INTO classified (room_id, event_id, ts) VALUES (?1, ?2, ?3)",
            self.room.as_str(),
            event_id.as_str(),
            ts
        ));
    }

    pub fn unclassify(&mut self, event_id: &EventId) {
        self.queue(statement!(
            "DELETE FROM classified WHERE room_id = ?1 AND event_id = ?2",
            self.room.as_str(),
            event_id.as_str()
        ));
    }

    async fn row(&mut self, event_id: &EventId) -> Result<Option<(u64, Document)>> {
        if let Some(row) = self.ahead.rows.get(event_id) {
            return Ok(row.clone());
        }
        let rows = self
            .read(statement!(
                "SELECT id, json FROM doc WHERE room_id = ?1 AND event_id = ?2",
                self.room.as_str(),
                event_id.as_str()
            ))
            .await?;
        Ok(rows
            .first()
            .and_then(|row| Some((int(row, 0)?, json_of(row, 1)?))))
    }

    pub async fn document(&mut self, event_id: &EventId) -> Result<Option<Document>> {
        Ok(self.row(event_id).await?.map(|(_, document)| document))
    }

    pub fn record_redacted(&mut self, event_id: &EventId) {
        self.queue(statement!(
            "INSERT OR IGNORE INTO redacted (room_id, event_id) VALUES (?1, ?2)",
            self.room.as_str(),
            event_id.as_str()
        ));
    }

    pub async fn edit_target(&mut self, edit: &EventId) -> Result<Option<OwnedEventId>> {
        let rows = self
            .read(statement!(
                "SELECT target_id FROM edit WHERE room_id = ?1 AND edit_id = ?2",
                self.room.as_str(),
                edit.as_str()
            ))
            .await?;
        Ok(rows
            .first()
            .and_then(|row| OwnedEventId::try_from(text(row, 0)?).ok()))
    }

    pub fn set_edit(&mut self, edit: &EventId, target: &EventId) {
        self.queue(statement!(
            "INSERT OR REPLACE INTO edit (room_id, edit_id, target_id) VALUES (?1, ?2, ?3)",
            self.room.as_str(),
            edit.as_str(),
            target.as_str()
        ));
    }

    pub fn forget_edit(&mut self, edit: &EventId) {
        self.queue(statement!(
            "DELETE FROM edit WHERE room_id = ?1 AND edit_id = ?2",
            self.room.as_str(),
            edit.as_str()
        ));
    }

    pub fn forget_edits_to(&mut self, target: &EventId) {
        self.queue(statement!(
            "DELETE FROM edit WHERE room_id = ?1 AND target_id = ?2",
            self.room.as_str(),
            target.as_str()
        ));
    }

    pub async fn upsert(&mut self, document: &Document) -> Result<()> {
        if document.is_redacted(&self.redacted) {
            return Ok(());
        }
        let row = self.row(&document.event_id).await?;
        self.write(document, row);
        Ok(())
    }

    fn write(&mut self, document: &Document, row: Option<(u64, Document)>) {
        self.ahead.rows.remove(&document.event_id);
        if let Some(edit) = &document.edit_id {
            self.set_edit(edit, &document.event_id);
        }
        if let Some((id, indexed)) = row {
            if indexed.body == document.body {
                if indexed != *document {
                    self.queue(statement!(
                        "UPDATE doc SET ts = ?1, sender = ?2, state = ?3, attachment = ?4, json = ?5
                         WHERE id = ?6",
                        document.origin_server_ts,
                        document.sender.as_str(),
                        document.state,
                        document.listed(),
                        document_json(document),
                        id
                    ));
                }
                return;
            }
            self.queue(statement!("DELETE FROM doc WHERE id = ?1", id));
        }
        self.queue(statement!(
            "INSERT INTO doc (room_id, event_id, ts, sender, state, attachment, json)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            self.room.as_str(),
            document.event_id.as_str(),
            document.origin_server_ts,
            document.sender.as_str(),
            document.state,
            document.listed(),
            document_json(document)
        ));
        self.queue(statement!(
            "INSERT INTO fts (rowid, text) VALUES (last_insert_rowid(), ?1)",
            indexed_text(&document.body)
        ));
    }

    pub fn remove(&mut self, event_id: &EventId) {
        self.ahead.rows.remove(event_id);
        self.queue(statement!(
            "DELETE FROM doc WHERE room_id = ?1 AND event_id = ?2",
            self.room.as_str(),
            event_id.as_str()
        ));
    }

    pub fn forget_message(&mut self, event_id: &EventId) {
        self.ahead.pending_edits.remove(event_id);
        self.queue(statement!(
            "DELETE FROM pending_edit WHERE room_id = ?1 AND target_id = ?2",
            self.room.as_str(),
            event_id.as_str()
        ));
        self.remove(event_id);
    }

    pub fn remove_pending_edit(&mut self, edit: &EventId) {
        self.ahead.pending_edits.clear();
        self.queue(statement!(
            "DELETE FROM pending_edit WHERE room_id = ?1 AND edit_id = ?2",
            self.room.as_str(),
            edit.as_str()
        ));
    }

    pub fn queue_edit(
        &mut self,
        target: &EventId,
        edit: &EventId,
        event: &impl serde::Serialize,
    ) -> Result<()> {
        let event = serde_json::to_vec(event).map_err(|error| SqlError(error.to_string()))?;
        self.ahead.pending_edits.remove(target);
        self.queue(statement!(
            "INSERT OR REPLACE INTO pending_edit (room_id, target_id, edit_id, event)
             VALUES (?1, ?2, ?3, ?4)",
            self.room.as_str(),
            target.as_str(),
            edit.as_str(),
            event
        ));
        Ok(())
    }

    pub async fn apply_pending(
        &mut self,
        document: Document,
        apply: ApplyEdits,
    ) -> Result<Document> {
        if document.encrypted.is_none() {
            return Ok(document);
        }
        let rows = match self.ahead.pending_edits.remove(&document.event_id) {
            Some(rows) => rows,
            None => {
                self.read(statement!(
                    "SELECT edit_id, event FROM pending_edit WHERE room_id = ?1 AND target_id = ?2",
                    self.room.as_str(),
                    document.event_id.as_str()
                ))
                .await?
            }
        };
        Ok(self.apply_edits(document, &rows, apply))
    }

    fn apply_edits(
        &mut self,
        mut document: Document,
        rows: &[Vec<Value>],
        apply: ApplyEdits,
    ) -> Document {
        if rows.is_empty() {
            return document;
        }
        self.queue(statement!(
            "DELETE FROM pending_edit WHERE room_id = ?1 AND target_id = ?2",
            self.room.as_str(),
            document.event_id.as_str()
        ));
        let edits = rows
            .iter()
            .filter_map(|row| {
                Some(PendingEdit {
                    edit_id: OwnedEventId::try_from(text(row, 0)?).ok()?,
                    event: row.get(1)?.as_blob()?.to_vec(),
                })
            })
            .collect();
        for edit in apply(&mut document, edits, &self.redacted) {
            self.forget_edit(&edit);
        }
        document
    }

    /// Reads the indexed rows and pending edits of many events in one batch, which answers the
    /// reads that follow until the event is written to.
    pub async fn read_ahead(&mut self, event_ids: &[OwnedEventId]) -> Result<()> {
        for chunk in event_ids.chunks(PREFETCH_CHUNK) {
            let pending_edits = self.select_in(
                "SELECT target_id, edit_id, event FROM pending_edit WHERE room_id = ?1 AND target_id IN",
                chunk,
            );
            let rows = self.select_in(
                "SELECT event_id, id, json FROM doc WHERE room_id = ?1 AND event_id IN",
                chunk,
            );
            self.queue(pending_edits);
            self.queue(rows);
            let mut answers = self.store.run(std::mem::take(&mut self.queued)).await?;
            let rows = answers.pop().unwrap_or_default();
            let pending_edits = answers.pop().unwrap_or_default();

            for event_id in chunk {
                self.ahead.rows.insert(event_id.clone(), None);
                self.ahead
                    .pending_edits
                    .insert(event_id.clone(), Rows::new());
            }
            for row in rows {
                if let Some(known) = text(&row, 0).and_then(|id| self.ahead.rows.get_mut(id)) {
                    *known = int(&row, 1).zip(json_of(&row, 2));
                }
            }
            for row in pending_edits {
                if let Some(known) =
                    text(&row, 0).and_then(|id| self.ahead.pending_edits.get_mut(id))
                {
                    known.push(row.into_iter().skip(1).collect());
                }
            }
        }
        Ok(())
    }

    fn select_in(&self, sql: &str, ids: &[OwnedEventId]) -> Statement {
        let mut params = vec![Value::from(self.room.as_str())];
        params.extend(ids.iter().map(|id| Value::from(id.as_str())));
        let marks = (2..=params.len())
            .map(|index| format!("?{index}"))
            .collect::<Vec<_>>()
            .join(", ");
        Statement {
            sql: format!("{sql} ({marks})"),
            params,
        }
    }

    /// Takes in what another device indexed.
    pub async fn import(
        &mut self,
        documents: Vec<Document>,
        classified: Vec<(OwnedEventId, u64)>,
        edits: Vec<(OwnedEventId, OwnedEventId)>,
        apply: ApplyEdits,
    ) -> Result<()> {
        let floor = self.store.floor(&self.room).await?;
        for (edit, target) in edits {
            self.queue(statement!(
                "INSERT OR IGNORE INTO edit (room_id, edit_id, target_id) VALUES (?1, ?2, ?3)",
                self.room.as_str(),
                edit.as_str(),
                target.as_str()
            ));
        }
        let mut seen = HashSet::new();
        let mut documents: Vec<_> = documents
            .into_iter()
            .rev()
            .filter(|document| {
                document.origin_server_ts >= floor
                    && !document.is_redacted(&self.redacted)
                    && seen.insert(document.event_id.clone())
            })
            .collect();
        documents.reverse();
        let event_ids: Vec<_> = documents
            .iter()
            .map(|document| document.event_id.clone())
            .collect();
        self.read_ahead(&event_ids).await?;
        for document in documents {
            let row = self.row(&document.event_id).await?;
            let document = adopt_edit(
                document,
                row.as_ref().map(|(_, indexed)| indexed),
                &self.redacted,
            );
            let document = self.apply_pending(document, apply).await?;
            self.write(&document, row);
        }
        for (event_id, ts) in classified {
            if ts >= floor {
                self.mark_classified(&event_id, ts);
            }
        }
        self.commit().await
    }
}
