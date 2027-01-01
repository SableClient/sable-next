use std::collections::HashMap;
use std::sync::Arc;

use matrix_sdk::BoxFuture;
use matrix_sdk::ruma::{device_id, owned_user_id};
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender, unbounded_channel};

use crate::CallMode;
use crate::host::{CallEvent, CallHost, Host};
use crate::membership::CallMember;
use crate::slot::{LEGACY_SLOT_ID, SLOT_ID};

pub(crate) fn member(mode: CallMode, created_ts: u64, foci: &[&str]) -> CallMember {
    CallMember {
        user_id: owned_user_id!("@user:example.org"),
        device_id: Some(device_id!("DEVICE").to_owned()),
        member_id: None,
        event_id: None,
        identity: "@user:example.org:DEVICE".to_owned(),
        alternate_identity: None,
        mode,
        slot: if mode == CallMode::Matrix2 {
            SLOT_ID
        } else {
            LEGACY_SLOT_ID
        },
        created_ts,
        joined_ts: created_ts,
        expires_at_ms: None,
        foci: foci.iter().map(ToString::to_string).collect(),
        screen_sharing: false,
        deafened: false,
        focus_servers: HashMap::default(),
    }
}

struct TestHost(UnboundedSender<CallEvent>);

impl CallHost for TestHost {
    fn is_current(&self) -> bool {
        true
    }

    fn emit(&self, event: CallEvent) {
        let _ = self.0.send(event);
    }

    fn leave_then_emit(&self, event: CallEvent) {
        self.emit(event);
    }

    fn spawn(&self, work: BoxFuture<'static, ()>) {
        drop(matrix_sdk::executor::spawn(work));
    }

    fn http_client(&self) -> Option<matrix_sdk::reqwest::Client> {
        Some(matrix_sdk::reqwest::Client::new())
    }
}

pub(crate) fn test_host() -> (Host, UnboundedReceiver<CallEvent>) {
    let (send, events) = unbounded_channel();
    (Arc::new(TestHost(send)), events)
}
