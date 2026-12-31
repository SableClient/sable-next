//! The account's bookmarks as a view the core keeps current and pushes to the frontend,
//! also when another device changes them.

use serde::Serialize;

use crate::SignedIn;
use crate::protocol::{BookmarkView, CoreEvent, RpcError, SubscriptionId};
use crate::view_task::{Change, Next, View};

/// Later changes arrive as `bookmarks_view_changed` events for `subscription`.
#[derive(Debug, Serialize)]
#[sable_macros::wire(inline)]
pub struct SubscribeBookmarksOk {
    pub subscription: SubscriptionId,
    /// The newest one comes first.
    pub bookmarks: Vec<BookmarkView>,
}

#[derive(Debug, Clone)]
pub(crate) enum BookmarkSignal {
    Index,
    /// What a write by this device left behind, applied without waiting for it to sync back.
    Saved(BookmarkView),
    Removed {
        bookmark_id: String,
    },
}

#[derive(Default)]
struct Bookmarks(Vec<BookmarkView>);

impl View for Bookmarks {
    type Signal = BookmarkSignal;
    type Shown = Vec<BookmarkView>;

    fn change(&mut self, change: Change<BookmarkSignal>) -> Next {
        match change {
            Change::Signal(BookmarkSignal::Saved(bookmark)) => {
                self.0
                    .retain(|kept| kept.bookmark_id != bookmark.bookmark_id);
                self.0.push(bookmark);
                self.sort();
                Next::Send
            }
            Change::Signal(BookmarkSignal::Removed { bookmark_id }) => {
                self.0.retain(|kept| kept.bookmark_id != bookmark_id);
                Next::Send
            }
            Change::Signal(BookmarkSignal::Index) | Change::Missed | Change::Online => Next::Load,
        }
    }

    async fn load(&mut self, session: &SignedIn) -> Result<(), RpcError> {
        self.0 = session.load_bookmarks(&self.0).await?;
        self.sort();
        Ok(())
    }

    fn shown(&self) -> Vec<BookmarkView> {
        self.0.clone()
    }

    fn event(subscription: SubscriptionId, bookmarks: Vec<BookmarkView>) -> CoreEvent {
        CoreEvent::BookmarksViewChanged {
            subscription,
            bookmarks,
        }
    }
}

impl Bookmarks {
    fn sort(&mut self) {
        self.0
            .sort_by_key(|bookmark| std::cmp::Reverse(bookmark.bookmarked_ts));
    }
}

impl SignedIn {
    pub(crate) async fn subscribe_bookmarks(&self) -> Result<SubscribeBookmarksOk, RpcError> {
        let signals = self.signals::<BookmarkSignal>();
        let mut view = Bookmarks::default();
        view.load(self).await?;
        let (subscription, bookmarks) = self.follow_view(signals, view, false)?;
        Ok(SubscribeBookmarksOk {
            subscription,
            bookmarks,
        })
    }
}

#[cfg(test)]
#[path = "bookmarks_view_tests.rs"]
mod tests;
