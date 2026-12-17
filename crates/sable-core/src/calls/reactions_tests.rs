use matrix_sdk::ruma::events::relation::Reference;
use matrix_sdk::ruma::{EventId, event_id, owned_user_id, user_id};

use super::{CallReactionEventContent, accept};
use crate::calls::membership::{CallMember, RtcWire};
use crate::protocol::CallMode;

fn member(user: &str, device: &str, event_id: &EventId) -> CallMember {
    CallMember {
        user_id: user.try_into().unwrap(),
        device_id: Some(device.into()),
        member_id: None,
        event_id: Some(event_id.to_owned()),
        identity: String::new(),
        mode: CallMode::Matrix2,
        created_ts: 0,
        joined_ts: 0,
        expires_at_ms: None,
        foci: Vec::new(),
        screen_sharing: false,
        deafened: false,
        wire: RtcWire::Stable,
        focus_servers: std::collections::HashMap::default(),
    }
}

fn reaction(event_id: &EventId, emoji: &str) -> CallReactionEventContent {
    CallReactionEventContent {
        relates_to: Reference::new(event_id.to_owned()),
        emoji: emoji.to_owned(),
        name: "party".to_owned(),
        sound: None,
    }
}

#[test]
fn a_reaction_to_the_senders_current_membership_is_keyed_by_its_device() {
    let members = [member("@alice:example.org", "PHONE", event_id!("$current"))];
    let accepted = accept(
        &members,
        user_id!("@alice:example.org"),
        &reaction(event_id!("$current"), "🎉"),
    )
    .unwrap();
    assert_eq!(accepted.device_id, "PHONE");
    assert_eq!(accepted.emoji, "🎉");
}

#[test]
fn a_reaction_to_a_replaced_membership_event_is_ignored() {
    let members = [member("@alice:example.org", "PHONE", event_id!("$resent"))];
    assert!(
        accept(
            &members,
            user_id!("@alice:example.org"),
            &reaction(event_id!("$old"), "🎉"),
        )
        .is_none()
    );
}

#[test]
fn a_reaction_to_another_senders_membership_is_ignored() {
    let members = [member("@alice:example.org", "PHONE", event_id!("$alice"))];
    assert!(
        accept(
            &members,
            &owned_user_id!("@mallory:example.org"),
            &reaction(event_id!("$alice"), "🎉"),
        )
        .is_none()
    );
}

#[test]
fn an_empty_emoji_is_ignored() {
    let members = [member("@alice:example.org", "PHONE", event_id!("$current"))];
    for emoji in ["", "  "] {
        assert!(
            accept(
                &members,
                user_id!("@alice:example.org"),
                &reaction(event_id!("$current"), emoji),
            )
            .is_none()
        );
    }
}

#[test]
fn only_the_first_grapheme_is_kept() {
    let members = [member("@alice:example.org", "PHONE", event_id!("$current"))];
    for (sent, kept) in [
        ("👍🎉", "👍"),
        ("😵\u{200d}💫x", "😵\u{200d}💫"),
        ("🛎\u{fe0f}!", "🛎\u{fe0f}"),
    ] {
        let accepted = accept(
            &members,
            user_id!("@alice:example.org"),
            &reaction(event_id!("$current"), sent),
        )
        .unwrap();
        assert_eq!(accepted.emoji, kept);
    }
}

#[test]
fn only_an_mxc_custom_sound_is_passed_on() {
    let members = [member("@alice:example.org", "PHONE", event_id!("$current"))];
    let with = |sound: &str| {
        let content = CallReactionEventContent {
            sound: Some(sound.to_owned()),
            ..reaction(event_id!("$current"), "📯")
        };
        accept(&members, user_id!("@alice:example.org"), &content)
            .unwrap()
            .sound
    };
    assert_eq!(
        with("mxc://example.org/horn").as_deref(),
        Some("mxc://example.org/horn")
    );
    assert_eq!(with("https://example.org/horn.ogg"), None);
}
