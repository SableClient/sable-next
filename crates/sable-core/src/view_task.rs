//! What the core-owned views share: the task that feeds one subscription and
//! the delay that folds a burst of reload requests into one reload.
//!
//! A view subscribes to its signals before its first read, so a change during that read is
//! applied on top of it rather than lost.
//!
//! A future the loop only polls in its `select!` stops while a branch awaits, and can hold a
//! lock that branch waits for. Spawn it, or keep every branch free of awaits.

use std::future::Future;
use std::time::Duration;

use matrix_sdk::SendOutsideWasm;
use matrix_sdk::executor::spawn;
use web_time::Instant;

use crate::protocol::{RpcCode, RpcError, SubscriptionId};
use crate::subscriptions::due;
use crate::tasks::JoinHandleExt;
use crate::{SignedIn, Subscription, SubscriptionKind};

/// Each reload reads from the store, so a burst of changes reloads once.
pub(crate) const RELOAD_DELAY: Duration = Duration::from_millis(500);

impl SignedIn {
    /// The task ends with the session or when `timeline.unsubscribe` closes it.
    pub(crate) fn register_view<F>(
        &self,
        subscription: SubscriptionId,
        task: impl FnOnce(SignedIn) -> F,
    ) -> Result<(), RpcError>
    where
        F: Future<Output = ()> + SendOutsideWasm + 'static,
    {
        self.register_view_as(subscription, SubscriptionKind::Other, task)
    }

    pub(crate) fn register_view_as<F>(
        &self,
        subscription: SubscriptionId,
        kind: SubscriptionKind,
        task: impl FnOnce(SignedIn) -> F,
    ) -> Result<(), RpcError>
    where
        F: Future<Output = ()> + SendOutsideWasm + 'static,
    {
        let session = self.clone();
        let work = task(self.clone());
        let task = spawn(async move {
            session.until_ended(work).await;
        })
        .abort_on_drop();

        let mut subscriptions = self.state().subscriptions.lock();
        if self.has_ended() {
            return Err(RpcCode::NotLoggedIn.into());
        }
        subscriptions.insert(
            subscription,
            Subscription {
                tasks: vec![task],
                timeline: None,
                overlay: None,
                thread_root: None,
                kind,
            },
        );
        Ok(())
    }
}

#[derive(Debug, Default)]
pub(crate) struct Deadline(Option<Instant>);

impl Deadline {
    pub(crate) fn at(delay: Duration) -> Self {
        Self(Some(Instant::now() + delay))
    }

    pub(crate) fn set(&mut self, delay: Duration) {
        self.0 = Some(Instant::now() + delay);
    }

    /// Keeps an earlier deadline, so a steady stream of requests still reloads.
    pub(crate) fn request(&mut self, delay: Duration) {
        if self.0.is_none() {
            self.set(delay);
        }
    }

    pub(crate) const fn clear(&mut self) {
        self.0 = None;
    }

    /// `None` while no deadline is set, zero once it has passed.
    pub(crate) fn remaining(&self) -> Option<Duration> {
        self.0
            .map(|at| at.saturating_duration_since(Instant::now()))
    }

    /// Pends forever while no deadline is set.
    pub(crate) async fn due(&self) {
        due(self
            .0
            .map(|at| at.saturating_duration_since(Instant::now())))
        .await;
    }
}
