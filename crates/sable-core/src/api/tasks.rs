use sable_macros::rpc;

use crate::SignedIn;
use crate::protocol::{RpcError, TaskView};

domain! {
    list,
    dismiss_failed,
}

#[rpc]
fn list(session: &SignedIn) -> Result<Vec<TaskView>, RpcError> {
    Ok(session.task_list().snapshot())
}

#[rpc]
fn dismiss_failed(session: &SignedIn) -> Result<(), RpcError> {
    session.task_list().dismiss_failed();
    Ok(())
}
