use sable_link_preview::{EmbedLink, InstagramKind, parse_public_url};
use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "typegen", derive(specta::Type))]
#[serde(tag = "provider", rename_all = "snake_case")]
pub enum EmbedLinkView {
    Youtube { id: String, start: Option<u32> },
    Tiktok { id: String, handle: String },
    TiktokShort,
    Instagram { code: String, reel: bool },
}

#[must_use]
pub fn embed_link(url: &str) -> Option<EmbedLinkView> {
    match sable_link_preview::embed_link(&parse_public_url(url, None)?)? {
        EmbedLink::Youtube(video) => Some(EmbedLinkView::Youtube {
            id: video.id,
            start: video.start,
        }),
        EmbedLink::Tiktok(post) => Some(EmbedLinkView::Tiktok {
            id: post.id,
            handle: post.handle,
        }),
        EmbedLink::TiktokShort(_) => Some(EmbedLinkView::TiktokShort),
        EmbedLink::Instagram(post) => Some(EmbedLinkView::Instagram {
            code: post.code,
            reel: post.kind == InstagramKind::Reel,
        }),
        _ => None,
    }
}
