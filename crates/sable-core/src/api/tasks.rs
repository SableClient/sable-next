use std::future::Future;

use serde::Deserialize;

use super::SessionHandler;
use crate::SignedIn;
use crate::protocol::{RpcError, TaskView};

domain! {
    list,
    dismiss_failed,
}

#[derive(Debug, Deserialize)]
#[cfg_attr(feature = "typegen", derive(specta::Type), specta(inline))]
pub struct ListParams {}

impl SessionHandler for ListParams {
    type Ok = Vec<TaskView>;

    fn run(self, session: &SignedIn) -> impl Future<Output = Result<Vec<TaskView>, RpcError>> {
        std::future::ready(Ok(session.task_list().snapshot()))
    }
}

#[derive(Debug, Deserialize)]
#[cfg_attr(feature = "typegen", derive(specta::Type), specta(inline))]
pub struct DismissFailedParams {}

impl SessionHandler for DismissFailedParams {
    type Ok = ();

    fn run(self, session: &SignedIn) -> impl Future<Output = Result<(), RpcError>> {
        session.task_list().dismiss_failed();
        std::future::ready(Ok(()))
    }
}
