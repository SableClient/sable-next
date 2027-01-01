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
use matrix_sdk_ui::sync_service::State as SyncState;
use tokio::sync::broadcast::{self, error::RecvError};
use web_time::Instant;

use crate::protocol::{CoreEvent, RpcCode, RpcError, SubscriptionId};
use crate::subscriptions::due;
use crate::tasks::JoinHandleExt;
use crate::{SignedIn, Subscription, SubscriptionKind};

/// Each reload reads from the store, so a burst of changes reloads once.
pub(crate) const RELOAD_DELAY: Duration = Duration::from_millis(500);

const SIGNAL_CAPACITY: usize = 256;

#[derive(Default)]
pub(crate) struct ViewSignals(parking_lot::Mutex<http::Extensions>);

impl SignedIn {
    pub(crate) fn signal<S: Clone + Send + Sync + 'static>(&self, signal: S) {
        if let Some(sender) = self
            .state()
            .view_signals
            .0
            .lock()
            .get::<broadcast::Sender<S>>()
        {
            let _ = sender.send(signal);
        }
    }

    pub(crate) fn signals<S: Clone + Send + Sync + 'static>(&self) -> broadcast::Receiver<S> {
        self.state()
            .view_signals
            .0
            .lock()
            .get_or_insert_with(|| broadcast::channel::<S>(SIGNAL_CAPACITY).0)
            .subscribe()
    }
}

pub(crate) enum Change<Signal> {
    Signal(Signal),
    Missed,
    Online,
}

pub(crate) enum Next {
    Keep,
    Send,
    Load,
}

pub(crate) trait View: SendOutsideWasm + 'static {
    type Signal: Clone + SendOutsideWasm + 'static;
    type Shown: Clone + PartialEq + SendOutsideWasm + 'static;

    fn change(&mut self, change: Change<Self::Signal>) -> Next;

    fn load(
        &mut self,
        session: &SignedIn,
    ) -> impl Future<Output = Result<(), RpcError>> + SendOutsideWasm;

    fn shown(&self) -> Self::Shown;

    fn event(subscription: SubscriptionId, shown: Self::Shown) -> CoreEvent;
}

pub(crate) async fn try_load<V: View>(view: &mut V, session: &SignedIn) -> bool {
    let loaded = view.load(session).await;
    if let Err(error) = &loaded {
        tracing::debug!(
            ?error,
            view = std::any::type_name::<V>(),
            "view unavailable"
        );
    }
    loaded.is_ok()
}

async fn follow<V: View>(
    session: &SignedIn,
    subscription: SubscriptionId,
    mut signals: broadcast::Receiver<V::Signal>,
    mut view: V,
    mut sent: V::Shown,
    mut failed: bool,
    mut load_at: Deadline,
) {
    let mut sync = session.sync_service().state();

    loop {
        let next = tokio::select! {
            signal = signals.recv() => match signal {
                Ok(signal) => view.change(Change::Signal(signal)),
                Err(RecvError::Lagged(_)) => view.change(Change::Missed),
                Err(RecvError::Closed) => return,
            },
            state = sync.next() => match state {
                Some(SyncState::Running) if failed => view.change(Change::Online),
                Some(_) => Next::Keep,
                None => return,
            },
            () = load_at.due() => {
                load_at.clear();
                failed = !try_load(&mut view, session).await;
                Next::Send
            }
        };
        match next {
            Next::Keep => {}
            Next::Load => load_at.request(RELOAD_DELAY),
            Next::Send => {
                let shown = view.shown();
                if shown != sent {
                    sent = shown.clone();
                    session.emit_if_current(V::event(subscription, shown));
                }
            }
        }
    }
}

impl SignedIn {
    pub(crate) fn follow_view<V: View>(
        &self,
        signals: broadcast::Receiver<V::Signal>,
        view: V,
        failed: bool,
    ) -> Result<(SubscriptionId, V::Shown), RpcError> {
        self.follow_view_from(signals, view, failed, Deadline::default())
    }

    pub(crate) fn follow_view_from<V: View>(
        &self,
        signals: broadcast::Receiver<V::Signal>,
        view: V,
        failed: bool,
        load_at: Deadline,
    ) -> Result<(SubscriptionId, V::Shown), RpcError> {
        let subscription = self.core().allocate_subscription();
        let shown = view.shown();
        let sent = shown.clone();
        self.register_view(subscription, |session| async move {
            follow(&session, subscription, signals, view, sent, failed, load_at).await;
        })?;
        Ok((subscription, shown))
    }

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

        let mut subscriptions = self.state().subscriptions.open.lock();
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
