use std::time::Duration;

use matrix_sdk::ruma::events::call::member::{
    ActiveFocus, ActiveLivekitFocus, Application, CallApplicationContent, CallMemberEventContent,
    CallScope, Focus, FocusSelection, LivekitFocus as RumaLivekitFocus,
};
use matrix_sdk::ruma::events::rtc::notification::CallIntent as RumaCallIntent;
use matrix_sdk::ruma::{
    MilliSecondsSinceUnixEpoch, OwnedDeviceId, OwnedRoomId, OwnedServerName, OwnedUserId, UInt,
};
use sable_model::rtc_slot::LEGACY_SLOT_ID;
use serde::Serialize;

use super::membership::{self, CallMember};
use crate::protocol::{CallIntent, CallMode};

impl From<CallIntent> for RumaCallIntent {
    fn from(intent: CallIntent) -> Self {
        match intent {
            CallIntent::Audio => Self::Audio,
            CallIntent::Video => Self::Video,
        }
    }
}

pub(super) fn content(
    room_id: &OwnedRoomId,
    own: &CallMember,
    intent: Option<CallIntent>,
) -> MembershipContent {
    content_at(room_id, own, intent, crate::now_ms())
}

#[expect(
    deprecated,
    reason = "calls still get their token from the JWT service of the earlier MSC4195"
)]
fn legacy_focus(alias: String, focus: String, server_name: Option<OwnedServerName>) -> Focus {
    let focus = if membership::is_sfu_url(&focus) {
        let mut livekit = RumaLivekitFocus::new(focus);
        livekit.server_name = server_name;
        livekit
    } else {
        let mut livekit = RumaLivekitFocus::with_service_url(focus);
        livekit.alias = Some(alias);
        livekit
    };
    Focus::LegacyLivekit(focus)
}

pub(super) fn content_at(
    room_id: &OwnedRoomId,
    own: &CallMember,
    intent: Option<CallIntent>,
    now_ms: u64,
) -> MembershipContent {
    let flags = SableFlags {
        screen_sharing: own.screen_sharing,
        deafened: own.deafened,
    };
    if own.mode == CallMode::Matrix2 {
        MembershipContent::Matrix2(Matrix2Out {
            application: Matrix2Application {
                kind: "m.call",
                intent: intent.map(|intent| match intent {
                    CallIntent::Audio => "m.audio",
                    CallIntent::Video => "m.video",
                }),
                capabilities: ["m.render_audio", "m.render_video"],
            },
            slot_id: own.slot,
            member: Matrix2Member {
                id: own.member_id.clone(),
                membership: "join",
                claimed: (own.slot == LEGACY_SLOT_ID).then(|| ClaimedDevice {
                    user_id: own.user_id.clone(),
                    device_id: own.device_id.clone(),
                }),
            },
            transports: Matrix2Transports {
                published: own
                    .foci
                    .iter()
                    .map(|url| Matrix2Focus {
                        kind: "m.livekit",
                        url: url.clone(),
                        server_name: own.focus_servers.get(url).cloned(),
                    })
                    .collect(),
                can_subscribe: ["m.livekit"],
            },
            msc4354_sticky_key: own.member_id.clone(),
            sticky_key: own.member_id.clone(),
            flags,
        })
    } else {
        let mut application = CallApplicationContent::new(String::new(), CallScope::Room);
        application.call_intent = intent.map(Into::into);
        let mut focus_active = ActiveLivekitFocus::new();
        focus_active.focus_selection = FocusSelection::from("multi_sfu");
        MembershipContent::Legacy(LegacyOut {
            session: CallMemberEventContent::new(
                Application::Call(application),
                own.own_device_id().to_owned(),
                ActiveFocus::Livekit(focus_active),
                own.foci
                    .iter()
                    .map(|focus| {
                        legacy_focus(
                            room_id.to_string(),
                            focus.clone(),
                            own.focus_servers.get(focus).cloned(),
                        )
                    })
                    .collect(),
                Some(MilliSecondsSinceUnixEpoch(
                    UInt::try_from(own.created_ts).unwrap_or(UInt::MAX),
                )),
                Some(Duration::from_millis(
                    now_ms
                        .saturating_sub(own.created_ts)
                        .saturating_add(14_400_000),
                )),
            ),
            membership_id: own
                .member_id
                .clone()
                .unwrap_or_else(|| own.identity.clone()),
            flags,
        })
    }
}

#[derive(Serialize)]
#[serde(untagged)]
pub(super) enum MembershipContent {
    Matrix2(Matrix2Out),
    Legacy(LegacyOut),
}

#[derive(Serialize)]
struct Matrix2Member {
    id: Option<String>,
    membership: &'static str,
    #[serde(flatten)]
    claimed: Option<ClaimedDevice>,
}

#[derive(Serialize)]
struct ClaimedDevice {
    user_id: OwnedUserId,
    device_id: Option<OwnedDeviceId>,
}

#[derive(Serialize)]
struct Matrix2Focus {
    #[serde(rename = "type")]
    kind: &'static str,
    url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    server_name: Option<OwnedServerName>,
}

#[derive(Serialize)]
struct Matrix2Transports {
    published: Vec<Matrix2Focus>,
    can_subscribe: [&'static str; 1],
}

#[derive(Serialize)]
pub(super) struct Matrix2Out {
    application: Matrix2Application,
    slot_id: &'static str,
    member: Matrix2Member,
    transports: Matrix2Transports,
    msc4354_sticky_key: Option<String>,
    sticky_key: Option<String>,
    #[serde(flatten)]
    flags: SableFlags,
}

#[derive(Serialize)]
struct Matrix2Application {
    #[serde(rename = "type")]
    kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    intent: Option<&'static str>,
    capabilities: [&'static str; 2],
}

#[derive(Serialize)]
struct SableFlags {
    #[serde(
        rename = "org.sable.screen_sharing",
        skip_serializing_if = "std::ops::Not::not"
    )]
    screen_sharing: bool,
    #[serde(
        rename = "org.sable.deafened",
        skip_serializing_if = "std::ops::Not::not"
    )]
    deafened: bool,
}

#[derive(Serialize)]
pub(super) struct LegacyOut {
    #[serde(flatten)]
    session: CallMemberEventContent,
    #[serde(rename = "membershipID")]
    membership_id: String,
    #[serde(flatten)]
    flags: SableFlags,
}

#[cfg(test)]
#[path = "content_tests.rs"]
mod tests;
