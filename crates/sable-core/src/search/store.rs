#[cfg(not(target_family = "wasm"))]
use crate::secrets::Key;

pub(crate) use matrix_search::{
    AttachmentPage, DiskParts, Removal, Result, RoomTx, Stats, Store, Undecrypted,
};

#[cfg(not(target_family = "wasm"))]
pub(crate) const DIRECTORY: &str = "search";
#[cfg(not(target_family = "wasm"))]
const SEARCH_KEY_INFO: &[u8] = b"sable.search";

/// The database key for an account, apart from the key its stores use.
#[cfg(not(target_family = "wasm"))]
fn search_key(store_key: &Key) -> Option<Key> {
    use hkdf::Hkdf;
    use sha2::Sha256;

    let mut key = Key::default();
    Hkdf::<Sha256>::new(None, store_key.as_slice())
        .expand(SEARCH_KEY_INFO, key.as_mut_slice())
        .ok()?;
    Some(key)
}

#[cfg(not(target_family = "wasm"))]
pub(crate) async fn open_account(store_id: &str) -> Store {
    let key = match crate::store_encryption::saved_key(store_id) {
        Ok(key) => key.as_ref().and_then(search_key),
        Err(error) => {
            tracing::warn!("the search index keeps to memory without its key: {error}");
            return Store::memory();
        }
    };
    let directory = std::path::Path::new(store_id).join(DIRECTORY);
    Store::open(directory, key).await.unwrap_or_else(|error| {
        tracing::warn!("the search index keeps to memory: {error}");
        Store::memory()
    })
}

#[cfg(target_family = "wasm")]
fn database(store_id: &str) -> String {
    format!("{store_id}-search.sqlite3")
}

#[cfg(target_family = "wasm")]
pub(crate) fn open_account(store_id: &str) -> std::future::Ready<Store> {
    std::future::ready(Store::open(database(store_id)))
}

#[cfg(target_family = "wasm")]
pub(crate) fn remove_database(store_id: &str) {
    matrix_search::web::remove(database(store_id));
}

#[cfg(test)]
mod tests {
    use super::{Key, search_key};

    #[test]
    fn the_search_key_differs_from_the_store_key_and_is_stable() {
        let store_key = Key::new([7; 32]);
        let search = search_key(&store_key).unwrap();

        assert_ne!(*search, *store_key);
        assert_eq!(*search, *search_key(&store_key).unwrap());
        assert_ne!(*search, *search_key(&Key::new([8; 32])).unwrap());
    }
}
