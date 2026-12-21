use std::collections::{BTreeMap, HashMap};
use std::time::Duration;

use futures_util::stream;
use matrix_sdk::executor::spawn;
use matrix_sdk::send_queue::RoomSendQueueUpdate;
use ruma::{OwnedTransactionId, RoomId};
use tokio::sync::broadcast::{Receiver, error::RecvError};
use tokio_stream::{Stream, StreamExt, StreamMap};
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

fn updates_of(
    updates: Receiver<RoomSendQueueUpdate>,
) -> impl Stream<Item = Option<RoomSendQueueUpdate>> {
    stream::unfold(updates, |mut updates| async move {
        match updates.recv().await {
            Ok(update) => Some((Some(update), updates)),
            Err(RecvError::Lagged(_)) => Some((None, updates)),
            Err(RecvError::Closed) => None,
        }
    })
}

impl SignedIn {
    pub(crate) fn watch_upload_progress(&self) {
        let mut queues = self.client().send_queue().subscribe();
        let session = self.clone();
        self.track_session_task(
            spawn(async move {
                let mut aggregate = UploadAggregate::default();
                let mut rooms = StreamMap::new();
                let unsent = session
                    .client()
                    .state_store()
                    .load_rooms_with_unsent_requests()
                    .await
                    .unwrap_or_default();
                for room_id in unsent {
                    if let Some(updates) = session.room_uploads(&room_id).await {
                        rooms.insert(room_id, Box::pin(updates_of(updates)));
                    }
                }
                loop {
                    tokio::select! {
                        update = queues.recv() => match update {
                            Ok(update) => {
                                if !rooms.contains_key(&update.room_id)
                                    && let Some(updates) = session.room_uploads(&update.room_id).await
                                {
                                    rooms.insert(update.room_id, Box::pin(updates_of(updates)));
                                }
                            }
                            Err(RecvError::Lagged(_)) => {}
                            Err(RecvError::Closed) => break,
                        },
                        Some((_, update)) = rooms.next(), if !rooms.is_empty() => match update {
                            Some(update) => aggregate.apply(&update),
                            None => aggregate.clear(),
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

    async fn room_uploads(&self, room_id: &RoomId) -> Option<Receiver<RoomSendQueueUpdate>> {
        let room = self.client().get_room(room_id)?;
        match room.send_queue().subscribe().await {
            Ok((_, updates)) => Some(updates),
            Err(error) => {
                tracing::debug!(%room_id, "upload progress unavailable: {error}");
                None
            }
        }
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

    async fn uploading(
        sent_after: Duration,
    ) -> (
        matrix_sdk::test_utils::mocks::MatrixMockServer,
        std::sync::Arc<crate::Core>,
        tokio::sync::mpsc::UnboundedReceiver<CoreEvent>,
    ) {
        use matrix_sdk::attachment::AttachmentConfig;
        use matrix_sdk::test_utils::mocks::MatrixMockServer;
        use ruma::{mxc_uri, room_id};
        use wiremock::matchers::{method, path_regex};
        use wiremock::{Mock, ResponseTemplate};

        let server = MatrixMockServer::new().await;
        let client = server.client_builder().build().await;
        client.send_queue().enable_upload_progress(true);
        server
            .mock_authenticated_media_config()
            .ok_default()
            .mount()
            .await;
        server.mock_room_state_encryption().plain().mount().await;
        server
            .mock_upload()
            .ok(mxc_uri!("mxc://example.org/file"))
            .mount()
            .await;
        Mock::given(method("PUT"))
            .and(path_regex(r"/send/m\.room\.message/"))
            .respond_with(
                ResponseTemplate::new(200)
                    .set_delay(sent_after)
                    .set_body_json(serde_json::json!({ "event_id": "$file" })),
            )
            .mount(server.server())
            .await;
        let room = server
            .sync_joined_room(&client, room_id!("!uploads:example.org"))
            .await;
        let (core, events) = crate::test_support::signed_in_core(&server, client).await;
        core.signed_in().unwrap().watch_upload_progress();
        tokio::task::yield_now().await;

        room.send_queue()
            .send_attachment(
                "file.bin",
                mime::APPLICATION_OCTET_STREAM,
                vec![0; 2048],
                AttachmentConfig::new(),
            )
            .await
            .unwrap();
        (server, core, events)
    }

    #[tokio::test]
    async fn a_queued_attachment_reports_its_bytes_until_it_is_sent() {
        let (_server, _core, mut events) = uploading(INTERVAL * 2).await;

        let mut totals = Vec::new();
        tokio::time::timeout(Duration::from_secs(10), async {
            while totals.last() != Some(&0) {
                if let CoreEvent::UploadsChanged { uploads } = events.recv().await.unwrap() {
                    totals.push(uploads.total);
                }
            }
        })
        .await
        .expect("the upload is reported and then cleared");
        assert!(totals.contains(&2048), "{totals:?}");
    }

    #[tokio::test]
    async fn a_session_that_ends_leaves_no_upload_reported() {
        let (_server, core, mut events) = uploading(Duration::from_secs(60)).await;
        let mut next_total = async || {
            tokio::time::timeout(Duration::from_secs(10), async {
                loop {
                    if let CoreEvent::UploadsChanged { uploads } = events.recv().await.unwrap() {
                        break uploads.total;
                    }
                }
            })
            .await
            .expect("an upload report")
        };
        assert_eq!(next_total().await, 2048);

        core.end_session().await;

        while next_total().await != 0 {}
    }
}
