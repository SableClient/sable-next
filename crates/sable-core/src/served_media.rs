//! Images the shells serve to the web view by URL, so their bytes never become
//! blobs: WebKit on iOS keeps a blob's memory after its URL is revoked.

use std::{
    collections::{HashMap, VecDeque},
    hash::{BuildHasher, RandomState},
    sync::{Arc, LazyLock},
};

use serde::Serialize;

use crate::{
    Core,
    media_kind::{MediaKind, media_kind},
    protocol::RpcError,
};

const MAX_SOURCES: usize = 4096;
const MAX_RETAINED_BYTES: usize = 32 * 1024 * 1024;
const SANDBOX: &str = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

static HASHER: LazyLock<RandomState> = LazyLock::new(RandomState::new);

struct Entry {
    source: String,
    width: u32,
    height: u32,
    mime: String,
    /* The registering fetch, so the first load needs no second one. */
    bytes: Option<Arc<[u8]>>,
}

#[derive(Default)]
pub(crate) struct Registry {
    entries: HashMap<String, Entry>,
    order: VecDeque<String>,
    retained: usize,
}

impl Registry {
    fn touch(&mut self, handle: &str) {
        if let Some(index) = self.order.iter().position(|held| held == handle) {
            self.order.remove(index);
        }
        self.order.push_back(handle.to_owned());
    }

    fn insert(&mut self, handle: String, entry: Entry) {
        if let Some(previous) = self.entries.remove(&handle) {
            self.retained -= previous.bytes.map_or(0, |bytes| bytes.len());
        }
        self.retained += entry.bytes.as_ref().map_or(0, |bytes| bytes.len());
        self.touch(&handle);
        self.entries.insert(handle, entry);
        while self.order.len() > MAX_SOURCES
            && let Some(oldest) = self.order.pop_front()
        {
            if let Some(evicted) = self.entries.remove(&oldest) {
                self.retained -= evicted.bytes.map_or(0, |bytes| bytes.len());
            }
        }
        for held in &self.order {
            if self.retained <= MAX_RETAINED_BYTES {
                break;
            }
            if let Some(bytes) = self
                .entries
                .get_mut(held)
                .and_then(|entry| entry.bytes.take())
            {
                self.retained -= bytes.len();
            }
        }
    }

    fn lookup(&mut self, handle: &str) -> Option<(String, u32, u32, String, Option<Arc<[u8]>>)> {
        let entry = self.entries.get(handle)?;
        let found = (
            entry.source.clone(),
            entry.width,
            entry.height,
            entry.mime.clone(),
            entry.bytes.clone(),
        );
        self.touch(handle);
        Some(found)
    }
}

#[derive(Debug, Serialize)]
pub struct RegisteredMedia {
    pub handle: String,
    pub mime: String,
    pub animated: Option<bool>,
}

pub struct ServedMedia {
    pub bytes: Vec<u8>,
    pub headers: Vec<(&'static str, String)>,
}

impl Core {
    /// Fetches the file once and hands back a handle a shell serves it under.
    ///
    /// # Errors
    ///
    /// Returns the same errors as [`Core::fetch_media`].
    pub async fn register_media(
        self: &Arc<Self>,
        source: String,
        width: u32,
        height: u32,
        mime: Option<String>,
    ) -> Result<RegisteredMedia, RpcError> {
        let bytes: Arc<[u8]> = self
            .fetch_media(source.clone(), width, height, false)
            .await?
            .into();
        let MediaKind { mime, animated } = media_kind(mime.as_deref(), &bytes);
        let handle = format!("{:016x}", HASHER.hash_one((&source, width, height)));
        self.served_media.lock().insert(
            handle.clone(),
            Entry {
                source,
                width,
                height,
                mime: mime.clone(),
                bytes: Some(bytes),
            },
        );
        Ok(RegisteredMedia {
            handle,
            mime,
            animated,
        })
    }

    /// `Ok(None)` for a handle this core never gave out or has forgotten.
    ///
    /// # Errors
    ///
    /// Returns the same errors as [`Core::fetch_media`] when the bytes must be fetched again.
    pub async fn served_media(
        self: &Arc<Self>,
        handle: &str,
    ) -> Result<Option<ServedMedia>, RpcError> {
        let Some((source, width, height, mime, bytes)) = self.served_media.lock().lookup(handle)
        else {
            return Ok(None);
        };
        let bytes = match bytes {
            Some(bytes) => bytes.to_vec(),
            None => self.fetch_media(source, width, height, false).await?,
        };
        Ok(Some(ServedMedia {
            bytes,
            headers: headers(&mime),
        }))
    }
}

fn headers(mime: &str) -> Vec<(&'static str, String)> {
    let content_type = if mime.starts_with("image/") {
        mime
    } else {
        "application/octet-stream"
    };
    vec![
        ("content-type", content_type.to_owned()),
        ("x-content-type-options", "nosniff".to_owned()),
        /* Decrypted attachments must not reach a disk cache. */
        ("cache-control", "no-store".to_owned()),
        ("content-security-policy", SANDBOX.to_owned()),
        /* Canvas reads and `fetch` from the app's own origin need it. */
        ("access-control-allow-origin", "*".to_owned()),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(bytes: usize) -> Entry {
        Entry {
            source: String::new(),
            width: 0,
            height: 0,
            mime: String::new(),
            bytes: Some(vec![0; bytes].into()),
        }
    }

    #[test]
    fn old_bytes_are_dropped_past_the_budget_but_the_handles_stay() {
        let mut registry = Registry::default();
        registry.insert("a".into(), entry(MAX_RETAINED_BYTES));
        registry.insert("b".into(), entry(1));
        assert!(registry.entries["a"].bytes.is_none());
        assert!(registry.entries["b"].bytes.is_some());
        assert_eq!(registry.retained, 1);
    }

    #[test]
    fn the_oldest_handles_go_past_the_limit() {
        let mut registry = Registry::default();
        for index in 0..MAX_SOURCES {
            registry.insert(index.to_string(), entry(0));
        }
        assert!(registry.lookup("0").is_some());
        registry.insert("next".into(), entry(0));
        assert!(registry.entries.contains_key("0"));
        assert!(!registry.entries.contains_key("1"));
        assert_eq!(registry.entries.len(), MAX_SOURCES);
    }

    #[test]
    fn only_images_keep_their_type() {
        assert_eq!(headers("image/png")[0].1, "image/png");
        assert_eq!(headers("text/html")[0].1, "application/octet-stream");
    }
}
