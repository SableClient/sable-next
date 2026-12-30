//! Which core views each browser page opened, so they can close once the page is gone.

use std::{
    collections::{HashMap, HashSet, hash_map::Entry},
    sync::Weak,
    time::Duration,
};

use sable_core::protocol::SubscriptionId;
use serde::Deserialize;
use uuid::Uuid;

use crate::UserRuntime;

/// How long a page that lost its socket can come back to the views it had open.
const PAGE_GRACE: Duration = Duration::from_mins(5);

#[derive(Default)]
struct Page {
    connection: u64,
    views: HashSet<SubscriptionId>,
}

#[derive(Default)]
pub(crate) struct Pages {
    open: HashMap<Uuid, Page>,
    last_connection: u64,
}

pub(crate) struct PageConnection {
    page: Uuid,
    connection: u64,
    /// The page came back after its views were closed.
    pub(crate) expired: bool,
}

/// What a subscribe call returns and an unsubscribe call takes.
#[derive(Deserialize)]
struct ViewRef {
    subscription: SubscriptionId,
}

pub(crate) fn opens_view(method: &str) -> bool {
    method
        .split_once('.')
        .is_some_and(|(_, name)| name.starts_with("subscribe"))
}

impl Pages {
    pub(crate) fn connect(&mut self, page: Uuid, resuming: bool) -> PageConnection {
        self.last_connection += 1;
        let expired = resuming && !self.open.contains_key(&page);
        self.open.entry(page).or_default().connection = self.last_connection;
        PageConnection {
            page,
            connection: self.last_connection,
            expired,
        }
    }

    /// False when the page is already gone.
    fn opened(&mut self, page: Uuid, view: SubscriptionId) -> bool {
        let Some(page) = self.open.get_mut(&page) else {
            return false;
        };
        page.views.insert(view);
        true
    }

    fn closed(&mut self, page: Uuid, view: SubscriptionId) {
        if let Some(page) = self.open.get_mut(&page) {
            page.views.remove(&view);
        }
    }

    /// The views left to close, none when the page has reconnected since.
    fn expire(&mut self, ended: &PageConnection) -> HashSet<SubscriptionId> {
        match self.open.entry(ended.page) {
            Entry::Occupied(page) if page.get().connection == ended.connection => {
                page.remove().views
            }
            _ => HashSet::new(),
        }
    }
}

impl PageConnection {
    pub(crate) async fn close_after_grace(self, runtime: Weak<UserRuntime>) {
        tokio::time::sleep(PAGE_GRACE).await;
        let Some(runtime) = runtime.upgrade() else {
            return;
        };
        let views = runtime.pages.lock().await.expire(&self);
        for view in views {
            runtime.close_view(view).await;
        }
    }
}

impl UserRuntime {
    /// Records the view a successful call opened or closed for `page`.
    pub(crate) async fn track_view(&self, page: Uuid, method: &str, params: &str, reply: &str) {
        if method == "timeline.unsubscribe" {
            if let Ok(view) = serde_json::from_str::<ViewRef>(params) {
                self.pages.lock().await.closed(page, view.subscription);
            }
        } else if opens_view(method)
            && let Ok(view) = serde_json::from_str::<ViewRef>(reply)
        {
            let kept = self.pages.lock().await.opened(page, view.subscription);
            if !kept {
                self.close_view(view.subscription).await;
            }
        }
    }

    async fn close_view(&self, view: SubscriptionId) {
        let params = serde_json::json!({ "subscription": view }).to_string();
        if let Err(error) = self.core.call("timeline.unsubscribe", &params).await {
            tracing::debug!(?error, "view of a closed page not released");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_keeps_its_views_across_a_reconnect_and_loses_them_once_gone() {
        let mut pages = Pages::default();
        let page = Uuid::new_v4();
        let first = pages.connect(page, false);
        assert!(!first.expired);
        assert!(pages.opened(page, SubscriptionId(1)));
        assert!(pages.opened(page, SubscriptionId(2)));
        pages.closed(page, SubscriptionId(1));

        let second = pages.connect(page, true);
        assert!(!second.expired);
        assert!(pages.expire(&first).is_empty());

        assert_eq!(pages.expire(&second), HashSet::from([SubscriptionId(2)]));
        assert!(!pages.opened(page, SubscriptionId(3)));
        assert!(pages.connect(page, true).expired);
    }
}
