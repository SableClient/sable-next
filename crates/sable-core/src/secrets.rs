use std::collections::HashMap;
use std::path::Path;
use std::sync::{Mutex, OnceLock};

use base64::Engine as _;

use crate::store::StoreError;

pub(crate) const KEY_SIZE: usize = 32;

pub(crate) type Key = zeroize::Zeroizing<[u8; KEY_SIZE]>;

/// Every call may block on IPC.
pub trait SecretBackend: Send + Sync {
    /// # Errors
    /// When the store cannot be reached.
    fn get(&self, name: &str) -> Result<Option<Vec<u8>>, StoreError>;
    /// # Errors
    /// When the store cannot be reached or refuses the write.
    fn set(&self, name: &str, secret: &[u8]) -> Result<(), StoreError>;
    /// # Errors
    /// When the store cannot be reached. A missing secret is not an error.
    fn delete(&self, name: &str) -> Result<(), StoreError>;
}

static BACKEND: OnceLock<Box<dyn SecretBackend>> = OnceLock::new();
static CACHE: Mutex<Option<HashMap<String, Key>>> = Mutex::new(None);

/// Only the first backend installed in a process is used.
pub fn install(backend: Box<dyn SecretBackend>) {
    let _ = BACKEND.set(backend);
}

fn backend() -> Result<&'static dyn SecretBackend, StoreError> {
    #[cfg(test)]
    let backend = Some(BACKEND.get_or_init(|| Box::new(MemorySecrets::default())));
    #[cfg(not(test))]
    let backend = BACKEND.get();
    backend.map(AsRef::as_ref).ok_or_else(|| {
        StoreError::SecretsUnavailable("no credential store is installed".to_owned())
    })
}

fn cached(id: &str) -> Option<Key> {
    CACHE
        .lock()
        .ok()?
        .as_ref()
        .and_then(|keys| keys.get(id).cloned())
}

fn remember(id: &str, key: Key) {
    if let Ok(mut cache) = CACHE.lock() {
        cache.get_or_insert_default().insert(id.to_owned(), key);
    }
}

fn read_id(id_file: &Path) -> Result<Option<String>, StoreError> {
    match std::fs::read_to_string(id_file) {
        Ok(id) if !id.trim().is_empty() => Ok(Some(id.trim().to_owned())),
        Ok(_) => Err(StoreError::Invalid("a key reference is empty")),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(source) => Err(StoreError::Path {
            path: id_file.to_owned(),
            source,
        }),
    }
}

/// Forgetting one of two references to the same key loses it for the other.
pub(crate) fn same_reference(first: &Path, second: &Path) -> Result<bool, StoreError> {
    Ok(read_id(first)? == read_id(second)?)
}

/// The key's name lives in `id_file`, beside the data it protects, so two data directories never
/// share a key. [`StoreError::KeyMissing`] means the reference outlived its key, as after a
/// restore onto another device.
pub(crate) fn load(id_file: &Path) -> Result<Option<Key>, StoreError> {
    let Some(id) = read_id(id_file)? else {
        return Ok(None);
    };
    if let Some(key) = cached(&id) {
        return Ok(Some(key));
    }
    let saved = zeroize::Zeroizing::new(backend()?.get(&id)?.ok_or(StoreError::KeyMissing)?);
    let key = Key::new(
        saved
            .as_slice()
            .try_into()
            .map_err(|_| StoreError::Invalid("a saved key has the wrong length"))?,
    );
    remember(&id, key.clone());
    Ok(Some(key))
}

/// When two processes create the key at once, the first reference written wins and the other
/// adopts its key. A reference whose key is gone is replaced: nothing it sealed opens anymore.
pub(crate) fn load_or_create(id_file: &Path) -> Result<Key, StoreError> {
    let replace = match load(id_file) {
        Ok(Some(key)) => return Ok(key),
        Ok(None) => false,
        Err(StoreError::KeyMissing) => true,
        Err(error) => return Err(error),
    };
    let mut key = Key::new([0u8; KEY_SIZE]);
    getrandom::fill(key.as_mut_slice()).map_err(StoreError::backend)?;
    let mut id = [0u8; 16];
    getrandom::fill(&mut id).map_err(StoreError::backend)?;
    let id = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(id);

    // Saved first, so a reference never names a key that was not stored.
    backend()?.set(&id, key.as_slice())?;
    if !write_reference(id_file, &id, replace)? {
        if let Err(error) = backend()?.delete(&id) {
            tracing::warn!("could not delete an unused key: {error}");
        }
        return load(id_file)?.ok_or(StoreError::KeyMissing);
    }
    remember(&id, key.clone());
    Ok(key)
}

#[cfg_attr(not(unix), expect(unused_mut, reason = "creation modes are unix only"))]
fn write_reference(id_file: &Path, id: &str, replace: bool) -> Result<bool, StoreError> {
    use std::io::Write;

    let directory = id_file
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    std::fs::create_dir_all(directory)?;
    let mut builder = tempfile::Builder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        builder.permissions(std::fs::Permissions::from_mode(0o600));
    }
    let mut temporary = builder.tempfile_in(directory)?;
    temporary.write_all(id.as_bytes())?;
    temporary.as_file().sync_all()?;
    let persisted = if replace {
        temporary.persist(id_file)
    } else {
        temporary.persist_noclobber(id_file)
    };
    match persisted {
        Ok(_) => Ok(true),
        Err(error) if error.error.kind() == std::io::ErrorKind::AlreadyExists => Ok(false),
        Err(error) => Err(StoreError::backend(error)),
    }
}

pub(crate) fn forget(id_file: &Path) {
    let id = match read_id(id_file) {
        Ok(Some(id)) => id,
        Ok(None) => return,
        Err(error) => {
            tracing::warn!("could not read a key reference: {error}");
            return;
        }
    };
    if let Ok(mut cache) = CACHE.lock()
        && let Some(keys) = cache.as_mut()
    {
        keys.remove(&id);
    }
    if let Err(error) = backend().and_then(|backend| backend.delete(&id)) {
        tracing::warn!("could not delete a saved key: {error}");
    }
    if let Err(error) = std::fs::remove_file(id_file)
        && error.kind() != std::io::ErrorKind::NotFound
    {
        tracing::warn!("could not remove a key reference: {error}");
    }
}

#[cfg(test)]
#[derive(Default)]
struct MemorySecrets(Mutex<HashMap<String, Vec<u8>>>);

#[cfg(test)]
impl SecretBackend for MemorySecrets {
    fn get(&self, name: &str) -> Result<Option<Vec<u8>>, StoreError> {
        Ok(self
            .0
            .lock()
            .map_err(|_| StoreError::Invalid("the secret map is poisoned"))?
            .get(name)
            .cloned())
    }

    fn set(&self, name: &str, secret: &[u8]) -> Result<(), StoreError> {
        self.0
            .lock()
            .map_err(|_| StoreError::Invalid("the secret map is poisoned"))?
            .insert(name.to_owned(), secret.to_vec());
        Ok(())
    }

    fn delete(&self, name: &str) -> Result<(), StoreError> {
        self.0
            .lock()
            .map_err(|_| StoreError::Invalid("the secret map is poisoned"))?
            .remove(name);
        Ok(())
    }
}

#[cfg(not(target_os = "android"))]
mod keyring {
    use std::collections::HashMap;
    use std::sync::Arc;

    use keyring_core::{CredentialStore, Error};

    use super::SecretBackend;
    use crate::store::StoreError;

    #[derive(Clone)]
    pub(super) struct Keyring {
        store: Arc<CredentialStore>,
        service: String,
        #[cfg(not(any(target_os = "ios", target_os = "macos", target_os = "windows")))]
        collection: Option<String>,
    }

    /// oo7 can lose a race and never answer, which would hang whatever waits on the key.
    #[cfg(not(any(target_os = "ios", target_os = "macos", target_os = "windows")))]
    pub(super) fn answered<T: Send + 'static>(
        work: impl FnOnce() -> Result<T, StoreError> + Send + 'static,
    ) -> Result<T, StoreError> {
        answered_within(std::time::Duration::from_secs(20), work)
    }

    #[cfg(not(any(target_os = "ios", target_os = "macos", target_os = "windows")))]
    fn answered_within<T: Send + 'static>(
        timeout: std::time::Duration,
        work: impl FnOnce() -> Result<T, StoreError> + Send + 'static,
    ) -> Result<T, StoreError> {
        let (sender, receiver) = std::sync::mpsc::sync_channel(1);
        std::thread::spawn(move || {
            let _ = sender.send(work());
        });
        receiver.recv_timeout(timeout).unwrap_or_else(|_| {
            Err(StoreError::SecretsUnavailable(
                "the Secret Service did not answer".to_owned(),
            ))
        })
    }

    #[cfg(not(any(target_os = "ios", target_os = "macos", target_os = "windows")))]
    pub(super) fn unlock_collection() {
        use secret_service::{EncryptionType, blocking::SecretService};

        let _ = answered_within(std::time::Duration::from_secs(600), || {
            let service =
                SecretService::connect(EncryptionType::Plain).map_err(StoreError::backend)?;
            let collection = service
                .get_default_collection()
                .or_else(|_| service.get_any_collection())
                .map_err(StoreError::backend)?;
            if collection.is_locked().map_err(StoreError::backend)? {
                collection.unlock().map_err(StoreError::backend)?;
            }
            Ok(())
        });
    }

    #[cfg(any(target_os = "ios", target_os = "macos", target_os = "windows"))]
    fn answered<T>(work: impl FnOnce() -> Result<T, StoreError>) -> Result<T, StoreError> {
        work()
    }

    /// `KWallet` serves its wallets without a `default` alias, where the store would write.
    #[cfg(not(any(target_os = "ios", target_os = "macos", target_os = "windows")))]
    fn collection_without_default_alias() -> Option<String> {
        use secret_service::{EncryptionType, blocking::SecretService};

        let service = SecretService::connect(EncryptionType::Plain).ok()?;
        if service.get_default_collection().is_ok() {
            return None;
        }
        service.get_any_collection().ok()?.get_label().ok()
    }

    fn unavailable(error: &Error) -> StoreError {
        StoreError::SecretsUnavailable(error.to_string())
    }

    fn failure(error: Error) -> StoreError {
        match error {
            Error::NoStorageAccess(_) => unavailable(&error),
            error => StoreError::backend(error),
        }
    }

    impl Keyring {
        pub(super) fn open(
            service: String,
            access_group: Option<&str>,
        ) -> Result<Self, StoreError> {
            #[cfg(target_os = "ios")]
            let store: Arc<CredentialStore> = {
                let configuration: HashMap<&str, &str> = access_group
                    .map(|group| ("access-group", group))
                    .into_iter()
                    .collect();
                apple_native_keyring_store::protected::Store::new_with_configuration(&configuration)
                    .map_err(|error| unavailable(&error))?
            };
            #[cfg(target_os = "macos")]
            let store: Arc<CredentialStore> = {
                let _ = access_group;
                apple_native_keyring_store::keychain::Store::new()
                    .map_err(|error| unavailable(&error))?
            };
            #[cfg(target_os = "windows")]
            let store: Arc<CredentialStore> = {
                let _ = access_group;
                windows_native_keyring_store::Store::new().map_err(|error| unavailable(&error))?
            };
            #[cfg(not(any(target_os = "ios", target_os = "macos", target_os = "windows")))]
            return {
                let _ = access_group;
                unlock_collection();
                answered(move || {
                    let keyring = Self::connect(service)?;
                    keyring.probe()?;
                    Ok(keyring)
                })
            };
            #[cfg(any(target_os = "ios", target_os = "macos", target_os = "windows"))]
            Ok(Self { store, service })
        }

        #[cfg(not(any(target_os = "ios", target_os = "macos", target_os = "windows")))]
        pub(super) fn connect(service: String) -> Result<Self, StoreError> {
            let store: Arc<CredentialStore> = zbus_secret_service_keyring_store::Store::new()
                .map_err(|error| unavailable(&error))?;
            Ok(Self {
                store,
                service,
                collection: collection_without_default_alias(),
            })
        }

        /// A Secret Service can answer reads and still refuse every write, as one started without
        /// a default collection does, so the first login save would fail instead.
        #[cfg(not(any(target_os = "ios", target_os = "macos", target_os = "windows")))]
        fn probe(&self) -> Result<(), StoreError> {
            let mut name = [0u8; 8];
            getrandom::fill(&mut name).map_err(StoreError::backend)?;
            let probe = self.entry(&format!("probe-{}", u64::from_le_bytes(name)))?;
            probe
                .set_secret(b"probe")
                .map_err(|error| unavailable(&error))?;
            match probe.delete_credential() {
                Ok(()) | Err(Error::NoEntry) => Ok(()),
                Err(error) => Err(unavailable(&error)),
            }
        }

        fn entry(&self, name: &str) -> Result<keyring_core::Entry, StoreError> {
            // The notification service extension reads while the device is locked.
            #[cfg(target_os = "ios")]
            let modifiers = HashMap::from([("access-policy", "AfterFirstUnlockThisDeviceOnly")]);
            #[cfg(any(target_os = "macos", target_os = "windows"))]
            let modifiers = HashMap::new();
            #[cfg(not(any(target_os = "ios", target_os = "macos", target_os = "windows")))]
            let modifiers: HashMap<&str, &str> = self
                .collection
                .as_deref()
                .map(|label| ("target", label))
                .into_iter()
                .collect();
            self.store
                .build(&self.service, name, Some(&modifiers))
                .map_err(failure)
        }
    }

    impl SecretBackend for Keyring {
        fn get(&self, name: &str) -> Result<Option<Vec<u8>>, StoreError> {
            let (keyring, name) = (self.clone(), name.to_owned());
            answered(move || match keyring.entry(&name)?.get_secret() {
                Ok(secret) => Ok(Some(secret)),
                Err(Error::NoEntry) => Ok(None),
                Err(error) => Err(failure(error)),
            })
        }

        fn set(&self, name: &str, secret: &[u8]) -> Result<(), StoreError> {
            let (keyring, name) = (self.clone(), name.to_owned());
            let secret = zeroize::Zeroizing::new(secret.to_vec());
            answered(move || keyring.entry(&name)?.set_secret(&secret).map_err(failure))
        }

        fn delete(&self, name: &str) -> Result<(), StoreError> {
            let (keyring, name) = (self.clone(), name.to_owned());
            answered(move || match keyring.entry(&name)?.delete_credential() {
                Ok(()) | Err(Error::NoEntry) => Ok(()),
                Err(error) => Err(failure(error)),
            })
        }
    }
}

impl<T: SecretBackend + ?Sized> SecretBackend for Box<T> {
    fn get(&self, name: &str) -> Result<Option<Vec<u8>>, StoreError> {
        (**self).get(name)
    }

    fn set(&self, name: &str, secret: &[u8]) -> Result<(), StoreError> {
        (**self).set(name, secret)
    }

    fn delete(&self, name: &str) -> Result<(), StoreError> {
        (**self).delete(name)
    }
}

/// Keys saved before the Flatpak moved to the Secret portal still sit in the host Secret Service.
/// The first read of each one copies it over, and the host copy stays for a downgrade.
#[cfg(any(
    test,
    all(
        unix,
        not(any(target_os = "macos", target_os = "ios", target_os = "android"))
    )
))]
mod migration {
    use super::SecretBackend;
    use crate::store::StoreError;

    pub(super) struct ReadThrough<Primary, Legacy> {
        pub(super) primary: Primary,
        pub(super) legacy: Legacy,
    }

    impl<Primary: SecretBackend, Legacy: SecretBackend> SecretBackend for ReadThrough<Primary, Legacy> {
        fn get(&self, name: &str) -> Result<Option<Vec<u8>>, StoreError> {
            if let Some(secret) = self.primary.get(name)? {
                return Ok(Some(secret));
            }
            let Some(secret) = self.legacy.get(name)? else {
                return Ok(None);
            };
            let secret = zeroize::Zeroizing::new(secret);
            if let Err(error) = self.primary.set(name, &secret) {
                tracing::warn!("could not copy a key to the Secret portal: {error}");
            }
            Ok(Some(secret.to_vec()))
        }

        fn set(&self, name: &str, secret: &[u8]) -> Result<(), StoreError> {
            self.primary.set(name, secret)
        }

        fn delete(&self, name: &str) -> Result<(), StoreError> {
            self.primary.delete(name)
        }
    }
}

#[cfg(all(
    unix,
    not(any(target_os = "macos", target_os = "ios", target_os = "android"))
))]
mod portal {
    use std::path::Path;
    use std::sync::{Arc, OnceLock};

    use super::SecretBackend;
    use super::keyring::{Keyring, answered, unlock_collection};
    use super::migration::ReadThrough;
    use crate::store::StoreError;

    pub(super) fn sandboxed() -> bool {
        Path::new("/.flatpak-info").exists()
    }

    const fn attributes<'a>(service: &'a str, name: &'a str) -> [(&'a str, &'a str); 2] {
        [("service", service), ("username", name)]
    }

    #[derive(Clone)]
    struct Portal {
        keyring: Arc<oo7::Keyring>,
        service: String,
    }

    impl SecretBackend for Portal {
        fn get(&self, name: &str) -> Result<Option<Vec<u8>>, StoreError> {
            let (portal, name) = (self.clone(), name.to_owned());
            answered(move || {
                async_io::block_on(async {
                    let found = portal
                        .keyring
                        .search_items(&attributes(&portal.service, &name))
                        .await
                        .map_err(StoreError::backend)?;
                    match found.first() {
                        Some(item) => {
                            let secret = item.secret().await.map_err(StoreError::backend)?;
                            Ok(Some(secret.as_bytes().to_vec()))
                        }
                        None => Ok(None),
                    }
                })
            })
        }

        fn set(&self, name: &str, secret: &[u8]) -> Result<(), StoreError> {
            let (portal, name) = (self.clone(), name.to_owned());
            let secret = zeroize::Zeroizing::new(secret.to_vec());
            answered(move || {
                async_io::block_on(portal.keyring.create_item(
                    &format!("keyring:{name}@{}", portal.service),
                    &attributes(&portal.service, &name),
                    oo7::Secret::blob(&*secret),
                    true,
                ))
                .map_err(StoreError::backend)
            })
        }

        fn delete(&self, name: &str) -> Result<(), StoreError> {
            let (portal, name) = (self.clone(), name.to_owned());
            answered(move || {
                async_io::block_on(portal.keyring.delete(&attributes(&portal.service, &name)))
                    .map_err(StoreError::backend)
            })
        }
    }

    /// Reads the host Secret Service, connecting on the first read that the portal could not
    /// answer. A host that cannot be reached holds nothing to migrate.
    struct Host {
        service: String,
        keyring: OnceLock<Option<Keyring>>,
    }

    impl Host {
        fn keyring(&self) -> Result<Option<&Keyring>, StoreError> {
            if let Some(keyring) = self.keyring.get() {
                return Ok(keyring.as_ref());
            }
            unlock_collection();
            let service = self.service.clone();
            let connected = answered(move || Ok(Keyring::connect(service).ok()))?;
            Ok(self.keyring.get_or_init(|| connected).as_ref())
        }
    }

    impl SecretBackend for Host {
        fn get(&self, name: &str) -> Result<Option<Vec<u8>>, StoreError> {
            self.keyring()?
                .map_or_else(|| Ok(None), |keyring| keyring.get(name))
        }

        fn set(&self, _: &str, _: &[u8]) -> Result<(), StoreError> {
            Err(StoreError::Invalid("the host Secret Service is only read"))
        }

        fn delete(&self, _: &str) -> Result<(), StoreError> {
            Err(StoreError::Invalid("the host Secret Service is only read"))
        }
    }

    pub(super) fn open(service: String) -> Result<Box<dyn SecretBackend>, StoreError> {
        let keyring = match answered(|| {
            async_io::block_on(oo7::Keyring::sandboxed()).map_err(StoreError::backend)
        }) {
            Ok(keyring) => keyring,
            Err(portal) => {
                tracing::warn!("the Secret portal failed, using the host Secret Service: {portal}");
                return Keyring::open(service, None)
                    .map(|keyring| -> Box<dyn SecretBackend> { Box::new(keyring) });
            }
        };
        Ok(Box::new(ReadThrough {
            primary: Portal {
                keyring: Arc::new(keyring),
                service: service.clone(),
            },
            legacy: Host {
                service,
                keyring: OnceLock::new(),
            },
        }))
    }
}

/// `access_group` shares the items with the iOS notification service extension.
///
/// # Errors
/// [`StoreError::SecretsUnavailable`] when the OS has no usable credential store.
#[cfg(not(target_os = "android"))]
pub fn install_os_keyring(service: String, access_group: Option<&str>) -> Result<(), StoreError> {
    install(Box::new(keyring::Keyring::open(service, access_group)?));
    Ok(())
}

#[cfg(not(any(target_os = "android", target_os = "ios", target_family = "wasm")))]
struct FileSecrets(std::path::PathBuf);

#[cfg(not(any(target_os = "android", target_os = "ios", target_family = "wasm")))]
impl SecretBackend for FileSecrets {
    fn get(&self, name: &str) -> Result<Option<Vec<u8>>, StoreError> {
        match std::fs::read(self.0.join(name)) {
            Ok(secret) => Ok(Some(secret)),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(error.into()),
        }
    }

    fn set(&self, name: &str, secret: &[u8]) -> Result<(), StoreError> {
        std::fs::create_dir_all(&self.0)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&self.0, std::fs::Permissions::from_mode(0o700))?;
        }
        crate::store::write_atomic_private(&self.0.join(name), secret)?;
        Ok(())
    }

    fn delete(&self, name: &str) -> Result<(), StoreError> {
        match std::fs::remove_file(self.0.join(name)) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(error.into()),
        }
    }
}

/// Stores keys in owner-only files under `directory/secrets`.
#[cfg(not(any(target_os = "android", target_os = "ios", target_family = "wasm")))]
pub fn install_file_secrets(directory: &Path) {
    install(Box::new(FileSecrets(directory.join("secrets"))));
}

/// Falls back to owner-only files under `directory` when the OS has no usable keyring. The first
/// start picks the store for good: leaving a keyring would orphan the keys already in it.
/// `SABLE_SECRET_STORE=files` overrides that.
///
/// # Errors
/// [`StoreError::SecretsUnavailable`] when the keyring this directory uses is unavailable.
#[cfg(not(any(target_os = "android", target_os = "ios", target_family = "wasm")))]
pub fn install_os_keyring_or_files(service: String, directory: &Path) -> Result<(), StoreError> {
    let choice = directory.join("secret-store");
    let chosen = match std::fs::read_to_string(&choice) {
        Ok(chosen) => Some(chosen),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
        Err(error) => return Err(error.into()),
    };
    let files = || Box::new(FileSecrets(directory.join("secrets")));
    if chosen.as_deref() == Some("files") {
        install(files());
        return Ok(());
    }
    if std::env::var_os("SABLE_SECRET_STORE").is_some_and(|store| store == "files") {
        if chosen.is_some() {
            tracing::warn!("leaving the system keyring for SABLE_SECRET_STORE=files");
        }
        keep_secrets_in_files(directory)?;
        install(files());
        return Ok(());
    }
    #[cfg(all(
        unix,
        not(any(target_os = "macos", target_os = "ios", target_os = "android"))
    ))]
    let opened = if portal::sandboxed() {
        portal::open(service)
    } else {
        keyring::Keyring::open(service, None)
            .map(|keyring| -> Box<dyn SecretBackend> { Box::new(keyring) })
    };
    #[cfg(not(all(
        unix,
        not(any(target_os = "macos", target_os = "ios", target_os = "android"))
    )))]
    let opened = keyring::Keyring::open(service, None);
    let keyring = match opened {
        Ok(keyring) => keyring,
        Err(error) if chosen.is_none() => {
            tracing::warn!("no usable system keyring, keeping keys in files instead: {error}");
            keep_secrets_in_files(directory)?;
            install(files());
            return Ok(());
        }
        Err(error) => return Err(error),
    };
    if chosen.is_none() {
        std::fs::create_dir_all(directory)?;
        crate::store::write_atomic(&choice, b"keyring")?;
    }
    #[cfg(target_os = "windows")]
    install(Box::new(dpapi::ProtectedFiles {
        directory: directory.join("protected-secrets"),
        keyring,
    }));
    #[cfg(not(target_os = "windows"))]
    install(Box::new(keyring));
    Ok(())
}

/// Credential Manager refuses writes once it is full (`ERROR_NOT_ENOUGH_MEMORY`), so new keys are
/// sealed to the Windows user with DPAPI instead. Keys saved in Credential Manager are still read.
#[cfg(target_os = "windows")]
mod dpapi {
    use std::path::PathBuf;

    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData,
    };

    use super::SecretBackend;
    use super::keyring::Keyring;
    use crate::store::StoreError;

    pub(super) struct ProtectedFiles {
        pub(super) directory: PathBuf,
        pub(super) keyring: Keyring,
    }

    #[expect(unsafe_code, reason = "DPAPI is only reachable through its C API")]
    fn transform(input: &[u8], protect: bool) -> Result<Vec<u8>, StoreError> {
        let data = CRYPT_INTEGER_BLOB {
            cbData: u32::try_from(input.len()).map_err(StoreError::backend)?,
            pbData: input.as_ptr().cast_mut(),
        };
        let mut output = CRYPT_INTEGER_BLOB {
            cbData: 0,
            pbData: std::ptr::null_mut(),
        };
        // SAFETY: both calls only read `data`, which borrows `input`, and allocate `output`.
        let done = unsafe {
            if protect {
                CryptProtectData(
                    &raw const data,
                    std::ptr::null(),
                    std::ptr::null(),
                    std::ptr::null(),
                    std::ptr::null(),
                    CRYPTPROTECT_UI_FORBIDDEN,
                    &raw mut output,
                )
            } else {
                CryptUnprotectData(
                    &raw const data,
                    std::ptr::null_mut(),
                    std::ptr::null(),
                    std::ptr::null(),
                    std::ptr::null(),
                    CRYPTPROTECT_UI_FORBIDDEN,
                    &raw mut output,
                )
            }
        };
        if done == 0 {
            return Err(std::io::Error::last_os_error().into());
        }
        // SAFETY: on success `output` holds `cbData` bytes allocated with `LocalAlloc`, freed here once.
        unsafe {
            let bytes = std::slice::from_raw_parts_mut(output.pbData, output.cbData as usize);
            let copy = bytes.to_vec();
            zeroize::Zeroize::zeroize(bytes);
            LocalFree(output.pbData.cast());
            Ok(copy)
        }
    }

    impl SecretBackend for ProtectedFiles {
        fn get(&self, name: &str) -> Result<Option<Vec<u8>>, StoreError> {
            match std::fs::read(self.directory.join(name)) {
                Ok(sealed) => transform(&sealed, false).map(Some),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                    self.keyring.get(name)
                }
                Err(error) => Err(error.into()),
            }
        }

        fn set(&self, name: &str, secret: &[u8]) -> Result<(), StoreError> {
            std::fs::create_dir_all(&self.directory)?;
            crate::store::write_atomic_private(
                &self.directory.join(name),
                &transform(secret, true)?,
            )?;
            Ok(())
        }

        fn delete(&self, name: &str) -> Result<(), StoreError> {
            match std::fs::remove_file(self.directory.join(name)) {
                Ok(()) => {}
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => return Err(error.into()),
            }
            self.keyring.delete(name)
        }
    }
}

/// Makes [`install_os_keyring_or_files`] keep the keys under `directory` in files from now on.
///
/// # Errors
/// When the choice cannot be written.
#[cfg(not(any(target_os = "android", target_os = "ios", target_family = "wasm")))]
pub fn keep_secrets_in_files(directory: &Path) -> Result<(), StoreError> {
    std::fs::create_dir_all(directory)?;
    crate::store::write_atomic(&directory.join("secret-store"), b"files")?;
    Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_key_is_found_again_from_its_reference() {
        let directory = tempfile::tempdir().unwrap();
        let reference = directory.path().join("key");

        assert!(super::load(&reference).unwrap().is_none());
        let key = super::load_or_create(&reference).unwrap();
        assert_eq!(super::load(&reference).unwrap(), Some(key.clone()));
        assert_eq!(super::load_or_create(&reference).unwrap(), key);

        super::forget(&reference);
        assert!(super::load(&reference).unwrap().is_none());
    }

    #[test]
    fn a_key_created_elsewhere_first_is_adopted() {
        let directory = tempfile::tempdir().unwrap();
        let reference = directory.path().join("key");
        let theirs = super::load_or_create(&reference).unwrap();
        let id = std::fs::read_to_string(&reference).unwrap();

        assert!(!super::write_reference(&reference, "late", false).unwrap());
        assert_eq!(std::fs::read_to_string(&reference).unwrap(), id);
        assert_eq!(super::load_or_create(&reference).unwrap(), theirs);
    }

    #[test]
    fn a_reference_without_its_key_is_reported() {
        let directory = tempfile::tempdir().unwrap();
        let reference = directory.path().join("key");
        std::fs::write(&reference, "never-saved").unwrap();

        assert!(matches!(
            super::load(&reference),
            Err(crate::store::StoreError::KeyMissing)
        ));
        let key = super::load_or_create(&reference).unwrap();
        assert_eq!(super::load(&reference).unwrap(), Some(key));
    }

    struct Unreachable;

    impl super::SecretBackend for Unreachable {
        fn get(&self, _: &str) -> Result<Option<Vec<u8>>, crate::store::StoreError> {
            Err(crate::store::StoreError::SecretsUnavailable(
                "locked".to_owned(),
            ))
        }

        fn set(&self, _: &str, _: &[u8]) -> Result<(), crate::store::StoreError> {
            unreachable!()
        }

        fn delete(&self, _: &str) -> Result<(), crate::store::StoreError> {
            unreachable!()
        }
    }

    fn read_through() -> super::migration::ReadThrough<super::MemorySecrets, super::MemorySecrets> {
        super::migration::ReadThrough {
            primary: super::MemorySecrets::default(),
            legacy: super::MemorySecrets::default(),
        }
    }

    #[test]
    fn a_legacy_key_is_copied_on_first_read_and_kept() {
        use super::SecretBackend as _;

        let store = read_through();
        store.legacy.set("key", b"old").unwrap();

        assert_eq!(store.get("key").unwrap(), Some(b"old".to_vec()));
        assert_eq!(store.primary.get("key").unwrap(), Some(b"old".to_vec()));
        assert_eq!(store.legacy.get("key").unwrap(), Some(b"old".to_vec()));
    }

    #[test]
    fn the_primary_key_wins_over_the_legacy_one() {
        use super::SecretBackend as _;

        let store = read_through();
        store.primary.set("key", b"new").unwrap();
        store.legacy.set("key", b"old").unwrap();

        assert_eq!(store.get("key").unwrap(), Some(b"new".to_vec()));
    }

    #[test]
    fn a_key_in_neither_store_is_missing() {
        use super::SecretBackend as _;

        assert_eq!(read_through().get("key").unwrap(), None);
    }

    #[test]
    fn an_unreadable_legacy_store_never_reads_as_missing() {
        use super::SecretBackend as _;

        let store = super::migration::ReadThrough {
            primary: super::MemorySecrets::default(),
            legacy: Unreachable,
        };

        store.get("key").unwrap_err();
        assert_eq!(store.primary.get("key").unwrap(), None);
    }

    #[test]
    fn writes_and_deletes_leave_the_legacy_store_alone() {
        use super::SecretBackend as _;

        let store = read_through();
        store.legacy.set("key", b"old").unwrap();
        store.set("key", b"new").unwrap();
        store.delete("key").unwrap();

        assert_eq!(store.primary.get("key").unwrap(), None);
        assert_eq!(store.legacy.get("key").unwrap(), Some(b"old".to_vec()));
    }
}
