use std::sync::Arc;

use sable_macros::rpc;

use crate::Core;
use crate::SignedIn;
use crate::protocol::{RpcError, RtcSignal};

domain! {
    signal,
    close,
}

#[rpc]
async fn signal(session: &SignedIn, session_id: String, signal: RtcSignal) -> Result<(), RpcError> {
    session.signal_rtc(&session_id, signal).await
}

#[rpc]
async fn close(core: &Arc<Core>, session_id: String) -> Result<(), RpcError> {
    if let Ok(session) = core.signed_in() {
        session.close_rtc(&session_id);
        session.close_search_peer(&session_id).await;
    }
    Ok(())
}
