use std::collections::HashSet;
use std::hash::BuildHasher;

use linkify::{LinkFinder, LinkKind};
use regex_lite::{Regex, RegexBuilder};
use ruma_common::{OwnedEventId, OwnedUserId};
use searchable::contains_whole;
use serde::{Deserialize, Serialize};

use crate::{
    IndexFilter, RoomAttachmentContentView, RoomAttachmentKind, RoomAttachmentView,
    SearchAttachment,
};

#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub struct Document {
    pub event_id: OwnedEventId,
    pub body: String,
    pub sender: OwnedUserId,
    pub origin_server_ts: u64,
    pub attachments: Vec<SearchAttachment>,
    pub has_link: bool,
    pub mentions: Vec<OwnedUserId>,
    pub in_thread: bool,
    #[serde(default)]
    pub edited_at: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub edit_id: Option<OwnedEventId>,
    /// Whether the message was encrypted. `None` for legacy documents and events other than
    /// `m.room.message`, which take no edits that arrived before them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub encrypted: Option<bool>,
    #[serde(default)]
    pub media: Vec<(Option<u32>, RoomAttachmentContentView)>,
    #[serde(default)]
    pub state: bool,
}

impl Document {
    #[must_use]
    pub fn new(
        event_id: OwnedEventId,
        sender: OwnedUserId,
        origin_server_ts: u64,
        body: String,
    ) -> Self {
        Self {
            event_id,
            has_link: contains_link(&body),
            body,
            sender,
            origin_server_ts,
            attachments: Vec::new(),
            mentions: Vec::new(),
            in_thread: false,
            edited_at: None,
            edit_id: None,
            encrypted: None,
            media: Vec::new(),
            state: false,
        }
    }

    #[must_use]
    pub fn is_redacted<S: BuildHasher>(&self, redacted: &HashSet<OwnedEventId, S>) -> bool {
        redacted.contains(&self.event_id)
            || self
                .edit_id
                .as_ref()
                .is_some_and(|edit| redacted.contains(edit))
    }

    /// Stored as the `attachment` column, the only rows a room's attachment list reads.
    pub(crate) const fn listed(&self) -> bool {
        self.has_link || !self.attachments.is_empty() || !self.media.is_empty()
    }

    pub(crate) fn attachment_items(&self, kind: RoomAttachmentKind) -> Vec<RoomAttachmentView> {
        let item = |gallery_index, content| RoomAttachmentView {
            event_id: self.event_id.clone(),
            gallery_index,
            sender: self.sender.clone(),
            timestamp: self.origin_server_ts,
            content,
        };
        if kind == RoomAttachmentKind::Link {
            if !self.has_link {
                return Vec::new();
            }
            let urls = link_urls(&self.body);
            if urls.is_empty() {
                return Vec::new();
            }
            return vec![item(
                None,
                RoomAttachmentContentView::Link {
                    urls,
                    body: self.body.clone(),
                },
            )];
        }
        self.media
            .iter()
            .filter(|(_, content)| fits(kind, content))
            .map(|(gallery_index, content)| item(*gallery_index, content.clone()))
            .collect()
    }

    #[must_use]
    pub fn carries(&self, attachment: SearchAttachment) -> bool {
        match attachment {
            SearchAttachment::Link => self.has_link,
            other => self.attachments.contains(&other),
        }
    }

    fn has_file_type(&self, kind: &str) -> bool {
        let kind = kind.trim_start_matches('.').to_ascii_lowercase();
        let named = |filename: &str, mime: Option<&str>| {
            filename
                .rsplit_once('.')
                .is_some_and(|(_, extension)| extension.eq_ignore_ascii_case(&kind))
                || mime.is_some_and(|mime| {
                    mime.rsplit_once('/')
                        .is_some_and(|(_, subtype)| subtype.eq_ignore_ascii_case(&kind))
                })
        };
        if self.media.is_empty() {
            return !self.attachments.is_empty() && named(&self.body, None);
        }
        self.media.iter().any(|(_, content)| match content {
            RoomAttachmentContentView::Image { filename, mime, .. }
            | RoomAttachmentContentView::Video { filename, mime, .. }
            | RoomAttachmentContentView::File { filename, mime, .. } => {
                named(filename, mime.as_deref())
            }
            RoomAttachmentContentView::Link { .. } => false,
        })
    }

    pub(crate) fn matches(&self, filter: &IndexFilter, terms: &FoldedTerms) -> bool {
        if !filter.senders.is_empty() && !filter.senders.contains(&self.sender) {
            return false;
        }
        if filter.not_senders.contains(&self.sender) {
            return false;
        }
        if filter
            .not_mentions
            .iter()
            .any(|mention| self.mentions.contains(mention))
        {
            return false;
        }
        if filter
            .not_has
            .iter()
            .any(|attachment| self.carries(*attachment))
        {
            return false;
        }
        if !filter.mentions.is_empty()
            && !filter
                .mentions
                .iter()
                .any(|mention| self.mentions.contains(mention))
        {
            return false;
        }
        if !filter.has.is_empty()
            && !filter
                .has
                .iter()
                .any(|attachment| self.carries(*attachment))
        {
            return false;
        }
        if filter
            .after_ts
            .is_some_and(|after| self.origin_server_ts < after)
        {
            return false;
        }
        if filter
            .before_ts
            .is_some_and(|before| self.origin_server_ts > before)
        {
            return false;
        }
        if filter
            .in_thread
            .is_some_and(|wanted| wanted != self.in_thread)
        {
            return false;
        }
        if filter
            .pinned
            .is_some_and(|wanted| wanted != terms.pinned.contains(&self.event_id))
        {
            return false;
        }

        if filter.state_events.unwrap_or(false) != self.state {
            return false;
        }
        if !filter.file_types.is_empty()
            && !filter
                .file_types
                .iter()
                .any(|kind| self.has_file_type(kind))
        {
            return false;
        }
        if filter
            .not_file_types
            .iter()
            .any(|kind| self.has_file_type(kind))
        {
            return false;
        }
        let folded = self.body.to_lowercase();
        if terms
            .pattern
            .as_ref()
            .is_some_and(|pattern| !pattern.matches(&self.body, &folded))
        {
            return false;
        }
        if !terms
            .phrases
            .iter()
            .all(|phrase| contains_whole(&folded, phrase))
        {
            return false;
        }
        !terms
            .exclude
            .iter()
            .any(|term| contains_whole(&folded, term))
    }
}

pub(crate) struct FoldedTerms {
    pub phrases: Vec<String>,
    pub exclude: Vec<String>,
    pub pinned: HashSet<OwnedEventId>,
    pub pattern: Option<BodyPattern>,
}

const PATTERN_SIZE_LIMIT: usize = 1 << 20;

pub(crate) enum BodyPattern {
    Regex(Regex),
    Literal(String),
}

impl BodyPattern {
    fn of(source: &str) -> Self {
        RegexBuilder::new(source)
            .case_insensitive(true)
            .size_limit(PATTERN_SIZE_LIMIT)
            .build()
            .map_or_else(|_| Self::Literal(source.to_lowercase()), Self::Regex)
    }

    fn matches(&self, body: &str, folded: &str) -> bool {
        match self {
            Self::Regex(pattern) => pattern.is_match(body) || pattern.is_match(folded),
            Self::Literal(text) => folded.contains(text.as_str()),
        }
    }
}

impl FoldedTerms {
    pub(crate) fn of(filter: &IndexFilter, pinned: HashSet<OwnedEventId>) -> Self {
        Self {
            pinned,
            pattern: filter.pattern.as_deref().map(BodyPattern::of),
            phrases: filter
                .phrases
                .iter()
                .map(|term| term.to_lowercase())
                .collect(),
            exclude: filter
                .exclude
                .iter()
                .map(|term| term.to_lowercase())
                .collect(),
        }
    }
}

#[must_use]
pub fn adopt_edit<S: BuildHasher>(
    mut document: Document,
    existing: Option<&Document>,
    redacted: &HashSet<OwnedEventId, S>,
) -> Document {
    let Some(existing) = existing else {
        return document;
    };
    if existing.sender != document.sender
        || existing.edited_at <= document.edited_at
        || existing.is_redacted(redacted)
        || existing.encrypted != document.encrypted
    {
        return document;
    }

    document.body.clone_from(&existing.body);
    document.has_link = existing.has_link;
    document.attachments.clone_from(&existing.attachments);
    document.mentions.clone_from(&existing.mentions);
    document.media.clone_from(&existing.media);
    document.edited_at = existing.edited_at;
    document.edit_id.clone_from(&existing.edit_id);
    document
}

#[must_use]
pub fn contains_link(body: &str) -> bool {
    LinkFinder::new().links(body).next().is_some()
}

fn link_urls(body: &str) -> Vec<String> {
    let mut finder = LinkFinder::new();
    finder.kinds(&[LinkKind::Url]);
    let mut urls: Vec<String> = Vec::new();
    for url in finder.links(body).map(|link| link.as_str()) {
        let lower = url.to_ascii_lowercase();
        let http = lower.starts_with("https://") || lower.starts_with("http://");
        if http && !urls.iter().any(|seen| seen == url) {
            urls.push(url.to_owned());
        }
    }
    urls
}

const fn fits(kind: RoomAttachmentKind, content: &RoomAttachmentContentView) -> bool {
    match kind {
        RoomAttachmentKind::Media => matches!(
            content,
            RoomAttachmentContentView::Image { .. } | RoomAttachmentContentView::Video { .. }
        ),
        RoomAttachmentKind::File => matches!(content, RoomAttachmentContentView::File { .. }),
        RoomAttachmentKind::Link => false,
    }
}
