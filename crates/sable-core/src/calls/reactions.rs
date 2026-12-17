use matrix_sdk::ruma::UserId;
use matrix_sdk::ruma::events::macros::EventContent;
use matrix_sdk::ruma::events::relation::Reference;
use serde::{Deserialize, Serialize};
use unicode_segmentation::UnicodeSegmentation as _;

use super::membership::CallMember;

pub(crate) const MAX_AGE_MS: u64 = 30_000;

/// Element Call's in-call reaction, which relates to the sender's own call membership event.
#[derive(Clone, Debug, Deserialize, Serialize, EventContent)]
#[ruma_event(type = "io.element.call.reaction", kind = MessageLike)]
pub(crate) struct CallReactionEventContent {
    #[serde(rename = "m.relates_to")]
    pub(crate) relates_to: Reference,
    #[serde(default)]
    pub(crate) emoji: String,
    #[serde(default)]
    pub(crate) name: String,
    #[serde(
        rename = "moe.sable.sound",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(crate) sound: Option<String>,
}

pub(crate) struct AcceptedReaction {
    pub(crate) device_id: String,
    pub(crate) emoji: String,
    pub(crate) sound: Option<String>,
}

pub(crate) fn accept(
    members: &[CallMember],
    sender: &UserId,
    content: &CallReactionEventContent,
) -> Option<AcceptedReaction> {
    let member = members.iter().find(|member| {
        member.user_id == sender && member.event_id.as_ref() == Some(&content.relates_to.event_id)
    })?;
    let emoji = content.emoji.graphemes(true).next()?;
    if emoji.trim().is_empty() {
        return None;
    }
    Some(AcceptedReaction {
        device_id: member.device_id.as_ref()?.to_string(),
        emoji: emoji.to_owned(),
        sound: content
            .sound
            .clone()
            .filter(|sound| sound.starts_with("mxc://")),
    })
}

#[cfg(test)]
#[path = "reactions_tests.rs"]
mod tests;
