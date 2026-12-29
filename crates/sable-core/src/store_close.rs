//! Names the store a slow close is stuck on, which only the SDK's log lines tell.

use std::sync::Arc;

use parking_lot::Mutex;
use tracing::field::{Field, Visit};
use tracing_subscriber::layer::Context;

tokio::task_local! {
    static STEP: CloseStep;
}

#[derive(Clone)]
pub(crate) struct CloseStep(Arc<Mutex<String>>);

impl CloseStep {
    pub(crate) fn current(&self) -> String {
        self.0.lock().clone()
    }
}

pub(crate) fn track<F: Future>(close: F) -> (CloseStep, impl Future<Output = F::Output>) {
    let step = CloseStep(Arc::new(Mutex::new("releasing the locks".to_owned())));
    (step.clone(), STEP.scope(step, close))
}

/// Filter it to [`StoreCloseLayer::TARGET`].
pub struct StoreCloseLayer;

impl StoreCloseLayer {
    pub const TARGET: &str = "matrix_sdk_sqlite::connection";
}

impl<S: tracing::Subscriber> tracing_subscriber::Layer<S> for StoreCloseLayer {
    fn on_event(&self, event: &tracing::Event<'_>, _: Context<'_, S>) {
        let _ = STEP.try_with(|step| event.record(&mut Message(&mut step.0.lock())));
    }
}

struct Message<'a>(&'a mut String);

impl Visit for Message<'_> {
    fn record_debug(&mut self, field: &Field, value: &dyn std::fmt::Debug) {
        if field.name() == "message" {
            *self.0 = format!("{value:?}");
        }
    }
}
