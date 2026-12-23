use std::ffi::{CStr, OsStr};
use std::os::unix::ffi::OsStrExt as _;
use std::path::Path;

const MOST_DESCRIPTORS: libc::c_int = 10_240;

/// Whether this process still has one of the SDK's databases open, its `-wal` and `-shm` included.
pub(crate) fn any() -> bool {
    // SAFETY: takes no arguments and only reads the process's descriptor limit
    #[expect(unsafe_code, reason = "std does not list open descriptors")]
    let limit = unsafe { libc::getdtablesize() };
    (0..limit.min(MOST_DESCRIPTORS)).any(is_database)
}

fn is_database(descriptor: libc::c_int) -> bool {
    let mut path = [0_u8; libc::PATH_MAX as usize];
    // SAFETY: F_GETPATH writes at most PATH_MAX bytes, and fails on a descriptor that is not open
    #[expect(unsafe_code, reason = "std does not tell a descriptor's path")]
    let found = unsafe { libc::fcntl(descriptor, libc::F_GETPATH, path.as_mut_ptr()) } == 0;
    found
        && CStr::from_bytes_until_nul(&path).is_ok_and(|path| {
            Path::new(OsStr::from_bytes(path.to_bytes()))
                .file_name()
                .is_some_and(|name| {
                    let name = name.as_bytes();
                    name.starts_with(b"matrix-sdk-")
                        && name.windows(8).any(|part| part == b".sqlite3")
                })
        })
}

#[cfg(test)]
mod tests {
    use matrix_sdk::StateStore as _;
    use matrix_sdk::ruma::{room_id, user_id};

    #[tokio::test]
    async fn an_sdk_store_counts_until_its_connections_are_gone() {
        assert!(!super::any());
        let dir = tempfile::tempdir().unwrap();
        let store = matrix_sdk::SqliteStateStore::open(dir.path(), None)
            .await
            .unwrap();
        store
            .get_profile(room_id!("!a:b.c"), user_id!("@a:b.c"))
            .await
            .unwrap();
        assert!(super::any());

        store.close().await.unwrap();
        tokio::time::timeout(std::time::Duration::from_secs(5), async {
            while super::any() {
                tokio::time::sleep(std::time::Duration::from_millis(5)).await;
            }
        })
        .await
        .expect("closing the store releases its files");
    }
}
