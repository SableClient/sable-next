use ruma_common::{OwnedEventId, OwnedUserId};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "snake_case")]
pub enum RoomAttachmentKind {
    Media,
    File,
    Link,
}

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct RoomAttachmentView {
    #[cfg_attr(feature = "specta", specta(type = String))]
    pub event_id: OwnedEventId,
    pub gallery_index: Option<u32>,
    #[cfg_attr(feature = "specta", specta(type = String))]
    pub sender: OwnedUserId,
    #[cfg_attr(feature = "specta", specta(type = specta_typescript::Number<u64>))]
    pub timestamp: u64,
    pub content: RoomAttachmentContentView,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum RoomAttachmentContentView {
    Image {
        filename: String,
        source: String,
        mime: Option<String>,
        #[cfg_attr(feature = "specta", specta(type = Option<specta_typescript::Number<u64>>))]
        width: Option<u64>,
        #[cfg_attr(feature = "specta", specta(type = Option<specta_typescript::Number<u64>>))]
        height: Option<u64>,
        blurhash: Option<String>,
        thumbnail: Option<String>,
        spoiler: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        alt: Option<String>,
    },
    Video {
        filename: String,
        source: String,
        mime: Option<String>,
        #[cfg_attr(feature = "specta", specta(type = Option<specta_typescript::Number<u64>>))]
        width: Option<u64>,
        #[cfg_attr(feature = "specta", specta(type = Option<specta_typescript::Number<u64>>))]
        height: Option<u64>,
        blurhash: Option<String>,
        thumbnail: Option<String>,
        spoiler: Option<String>,
    },
    File {
        filename: String,
        source: String,
        mime: Option<String>,
        #[cfg_attr(feature = "specta", specta(type = Option<specta_typescript::Number<u64>>))]
        size: Option<u64>,
    },
    Link {
        urls: Vec<String>,
        body: String,
    },
}
