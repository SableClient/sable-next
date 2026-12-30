use std::future::Future;


use super::SessionHandler;
use crate::SignedIn;
use crate::protocol::{RpcError, TaskView};

domain! {
    list,
    dismiss_failed,
}

#[sable_macros::wire(params)]
pub struct ListParams {}

impl SessionHandler for ListParams {
    type Ok = Vec<TaskView>;

    fn run(self, session: &SignedIn) -> impl Future<Output = Result<Vec<TaskView>, RpcError>> {
        std::future::ready(Ok(session.task_list().snapshot()))
    }
}

#[sable_macros::wire(params)]
pub struct DismissFailedParams {}

impl SessionHandler for DismissFailedParams {
    type Ok = ();

    fn run(self, session: &SignedIn) -> impl Future<Output = Result<(), RpcError>> {
        session.task_list().dismiss_failed();
        std::future::ready(Ok(()))
    }
}
