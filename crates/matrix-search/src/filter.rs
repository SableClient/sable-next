#[cfg(feature = "store")]
use ruma_common::{OwnedRoomId, OwnedUserId};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "snake_case")]
pub enum SearchAttachment {
    Image,
    Video,
    Audio,
    File,
    Link,
    Poll,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "snake_case")]
pub enum SearchOrder {
    #[default]
    Rank,
    Recent,
    Oldest,
}

#[cfg(feature = "store")]
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct IndexFilter {
    pub rooms: Vec<OwnedRoomId>,
    pub senders: Vec<OwnedUserId>,
    pub mentions: Vec<OwnedUserId>,
    pub has: Vec<SearchAttachment>,
    pub not_rooms: Vec<OwnedRoomId>,
    pub not_senders: Vec<OwnedUserId>,
    pub not_mentions: Vec<OwnedUserId>,
    pub not_has: Vec<SearchAttachment>,
    pub after_ts: Option<u64>,
    pub before_ts: Option<u64>,
    pub phrases: Vec<String>,
    pub exclude: Vec<String>,
    pub pinned: Option<bool>,
    pub in_thread: Option<bool>,
    pub file_types: Vec<String>,
    pub not_file_types: Vec<String>,
    pub pattern: Option<String>,
    pub state_events: Option<bool>,
    pub words: Vec<String>,
}
