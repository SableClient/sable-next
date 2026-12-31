//! The account's bookmarks as a view the core keeps current and pushes to the frontend,
//! also when another device changes them.

use matrix_sdk_ui::sync_service::State as SyncState;
use tokio::sync::broadcast::{self, error::RecvError};

use crate::SignedIn;
use crate::api::account::SubscribeBookmarksOk;
use crate::protocol::{BookmarkView, CoreEvent, RpcError, SubscriptionId};
use crate::view_task::{Deadline, RELOAD_DELAY};

#[derive(Debug, Clone)]
pub(crate) enum BookmarkSignal {
    Index,
    /// What a write by this device left behind, applied without waiting for it to sync back.
    Saved(BookmarkView),
    Removed {
        bookmark_id: String,
    },
}

fn sorted(mut bookmarks: Vec<BookmarkView>) -> Vec<BookmarkView> {
    bookmarks.sort_by_key(|bookmark| std::cmp::Reverse(bookmark.bookmarked_ts));
    bookmarks
}

fn without(bookmarks: &[BookmarkView], bookmark_id: &str) -> Vec<BookmarkView> {
    bookmarks
        .iter()
        .filter(|bookmark| bookmark.bookmark_id != bookmark_id)
        .cloned()
        .collect()
}

impl SignedIn {
    pub(crate) fn signal_bookmarks(&self, signal: BookmarkSignal) {
        let _ = self.state().bookmark_signals.send(signal);
    }

    pub(crate) async fn subscribe_bookmarks(&self) -> Result<SubscribeBookmarksOk, RpcError> {
        let signals = self.state().bookmark_signals.subscribe();
        let bookmarks = sorted(self.load_bookmarks(&[]).await?);
        let subscription = self.core().allocate_subscription();
        let shown = bookmarks.clone();
        self.register_view(subscription, |session| async move {
            run(&session, subscription, signals, shown).await;
        })?;
        Ok(SubscribeBookmarksOk {
            subscription,
            bookmarks,
        })
    }
}

async fn run(
    session: &SignedIn,
    subscription: SubscriptionId,
    mut signals: broadcast::Receiver<BookmarkSignal>,
    mut shown: Vec<BookmarkView>,
) {
    let mut sync = session.sync_service().state();
    let mut reload_at = Deadline::default();
    let mut failed = false;

    loop {
        let next = tokio::select! {
            signal = signals.recv() => match signal {
                Ok(BookmarkSignal::Saved(bookmark)) => {
                    let mut next = without(&shown, &bookmark.bookmark_id);
                    next.push(bookmark);
                    sorted(next)
                }
                Ok(BookmarkSignal::Removed { bookmark_id }) => without(&shown, &bookmark_id),
                Ok(BookmarkSignal::Index) | Err(RecvError::Lagged(_)) => {
                    reload_at.request(RELOAD_DELAY);
                    continue;
                }
                Err(RecvError::Closed) => return,
            },
            state = sync.next() => match state {
                Some(SyncState::Running) if failed => {
                    reload_at.request(RELOAD_DELAY);
                    continue;
                }
                Some(_) => continue,
                None => return,
            },
            () = reload_at.due() => {
                reload_at.clear();
                let read = session.load_bookmarks(&shown).await;
                failed = read.is_err();
                match read {
                    Ok(bookmarks) => sorted(bookmarks),
                    Err(error) => {
                        tracing::debug!(?error, "bookmarks unavailable");
                        continue;
                    }
                }
            }
        };
        if next != shown {
            shown = next;
            session.emit_if_current(CoreEvent::BookmarksViewChanged {
                subscription,
                bookmarks: shown.clone(),
            });
        }
    }
}

#[cfg(test)]
#[path = "bookmarks_view_tests.rs"]
mod tests;
