use std::collections::{BTreeMap, HashMap};
use std::time::Duration;

use matrix_sdk::executor::spawn;
use matrix_sdk::send_queue::RoomSendQueueUpdate;
use ruma::OwnedTransactionId;
use tokio::sync::broadcast::error::RecvError;
use web_time::Instant;

use crate::SignedIn;
use crate::protocol::{CoreEvent, UploadsView};
use crate::subscriptions::due;
use crate::tasks::JoinHandleExt;

const EMIT_INTERVAL: Duration = Duration::from_millis(250);

/// Each gallery item reports its own bytes, so progress is kept per item.
#[derive(Default)]
pub(crate) struct UploadAggregate {
    uploads: HashMap<OwnedTransactionId, BTreeMap<u64, (usize, usize)>>,
    failed: bool,
    changed: bool,
    emitted_at: Option<Instant>,
}

impl UploadAggregate {
    pub(crate) fn apply(&mut self, update: &RoomSendQueueUpdate) {
        match update {
            RoomSendQueueUpdate::MediaUpload {
                related_to,
                index,
                progress,
                ..
            } => {
                let item = (progress.current, progress.total);
                let items = self.uploads.entry(related_to.clone()).or_default();
                self.changed |= items.insert(*index, item) != Some(item);
            }
            RoomSendQueueUpdate::SentEvent { transaction_id, .. }
            | RoomSendQueueUpdate::CancelledLocalEvent { transaction_id } => {
                self.changed |= self.uploads.remove(transaction_id).is_some();
            }
            RoomSendQueueUpdate::SendError {
                transaction_id,
                is_recoverable: false,
                ..
            } if self.uploads.remove(transaction_id).is_some() => {
                self.failed = true;
                self.changed = true;
            }
            _ => {}
        }
    }

    /// Missed updates may have included the end of an upload.
    pub(crate) fn clear(&mut self) {
        self.changed |= !self.uploads.is_empty();
        self.uploads.clear();
    }

    fn wait(&self, now: Instant, interval: Duration) -> Option<Duration> {
        if !self.changed {
            return None;
        }
        Some(self.emitted_at.map_or(Duration::ZERO, |at| {
            (at + interval).saturating_duration_since(now)
        }))
    }

    fn take(&mut self, now: Instant) -> UploadsView {
        self.emitted_at = Some(now);
        self.changed = false;
        let (loaded, total) = self
            .uploads
            .values()
            .flat_map(BTreeMap::values)
            .fold((0, 0), |(loaded, total), (current, size)| {
                (loaded + *current as u64, total + *size as u64)
            });
        UploadsView {
            loaded,
            total,
            failed: std::mem::take(&mut self.failed),
        }
    }
}

impl SignedIn {
    pub(crate) fn watch_upload_progress(&self) {
        let mut updates = self.client().send_queue().subscribe();
        let session = self.clone();
        self.track_session_task(
            spawn(async move {
                let mut aggregate = UploadAggregate::default();
                loop {
                    tokio::select! {
                        update = updates.recv() => match update {
                            Ok(update) => aggregate.apply(&update.update),
                            Err(RecvError::Lagged(_)) => aggregate.clear(),
                            Err(RecvError::Closed) => break,
                        },
                        () = due(aggregate.wait(Instant::now(), EMIT_INTERVAL)) => {
                            let uploads = aggregate.take(Instant::now());
                            session.emit_if_current(CoreEvent::UploadsChanged { uploads });
                        }
                    }
                }
            })
            .abort_on_drop(),
        );
    }
}

#[cfg(test)]
mod tests {
    use matrix_sdk::send_queue::AbstractProgress;
    use ruma::event_id;

    use super::*;

    const INTERVAL: Duration = Duration::from_millis(250);

    fn upload(txn: &str, index: u64, current: usize, total: usize) -> RoomSendQueueUpdate {
        RoomSendQueueUpdate::MediaUpload {
            related_to: OwnedTransactionId::from(txn),
            index,
            file: None,
            progress: AbstractProgress { current, total },
        }
    }

    fn sent(txn: &str) -> RoomSendQueueUpdate {
        RoomSendQueueUpdate::SentEvent {
            transaction_id: OwnedTransactionId::from(txn),
            event_id: event_id!("$sent").to_owned(),
        }
    }

    fn error(txn: &str, is_recoverable: bool) -> RoomSendQueueUpdate {
        RoomSendQueueUpdate::SendError {
            transaction_id: OwnedTransactionId::from(txn),
            error: std::sync::Arc::new(matrix_sdk::Error::UnknownError("test".into())),
            is_recoverable,
        }
    }

    fn view(aggregate: &mut UploadAggregate) -> (u64, u64, bool) {
        let view = aggregate.take(Instant::now());
        (view.loaded, view.total, view.failed)
    }

    #[test]
    fn sums_real_bytes_across_uploads_and_gallery_items() {
        let mut aggregate = UploadAggregate::default();
        aggregate.apply(&upload("a", 0, 50, 100));
        aggregate.apply(&upload("b", 0, 10, 300));
        aggregate.apply(&upload("b", 1, 20, 200));
        aggregate.apply(&upload("b", 1, 40, 200));

        assert_eq!(view(&mut aggregate), (100, 600, false));
    }

    #[test]
    fn a_sent_or_cancelled_upload_leaves_the_total() {
        let mut aggregate = UploadAggregate::default();
        aggregate.apply(&upload("a", 0, 100, 100));
        aggregate.apply(&upload("b", 0, 5, 50));
        aggregate.apply(&upload("c", 0, 5, 50));
        aggregate.apply(&sent("a"));
        aggregate.apply(&RoomSendQueueUpdate::CancelledLocalEvent {
            transaction_id: OwnedTransactionId::from("b"),
        });

        assert_eq!(view(&mut aggregate), (5, 50, false));
    }

    #[test]
    fn an_unrecoverable_failure_is_flagged_once() {
        let mut aggregate = UploadAggregate::default();
        aggregate.apply(&upload("a", 0, 5, 50));
        aggregate.apply(&error("a", false));

        assert_eq!(view(&mut aggregate), (0, 0, true));
        assert_eq!(view(&mut aggregate), (0, 0, false));
    }

    #[test]
    fn a_recoverable_failure_keeps_the_upload() {
        let mut aggregate = UploadAggregate::default();
        aggregate.apply(&upload("a", 0, 5, 50));
        aggregate.take(Instant::now());
        aggregate.apply(&error("a", true));

        assert_eq!(aggregate.wait(Instant::now(), INTERVAL), None);
        assert_eq!(view(&mut aggregate), (5, 50, false));
    }

    #[test]
    fn updates_that_change_nothing_emit_nothing() {
        let mut aggregate = UploadAggregate::default();
        aggregate.apply(&sent("a"));
        aggregate.apply(&error("a", false));
        assert_eq!(aggregate.wait(Instant::now(), INTERVAL), None);

        aggregate.apply(&upload("a", 0, 5, 50));
        aggregate.take(Instant::now());
        aggregate.apply(&upload("a", 0, 5, 50));
        assert_eq!(aggregate.wait(Instant::now(), INTERVAL), None);
    }

    #[test]
    fn emits_at_once_then_holds_changes_until_the_interval_ends() {
        let mut aggregate = UploadAggregate::default();
        let start = Instant::now();
        aggregate.apply(&upload("a", 0, 1, 100));
        assert_eq!(aggregate.wait(start, INTERVAL), Some(Duration::ZERO));
        aggregate.take(start);

        let later = start + Duration::from_millis(10);
        aggregate.apply(&upload("a", 0, 2, 100));
        assert_eq!(
            aggregate.wait(later, INTERVAL),
            Some(Duration::from_millis(240))
        );
        assert_eq!(
            aggregate.wait(start + INTERVAL, INTERVAL),
            Some(Duration::ZERO)
        );
    }

    #[test]
    fn clearing_forgets_every_upload() {
        let mut aggregate = UploadAggregate::default();
        aggregate.apply(&upload("a", 0, 5, 50));
        aggregate.clear();

        assert_eq!(view(&mut aggregate), (0, 0, false));
    }
}
