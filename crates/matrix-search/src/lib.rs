//! A local search index for Matrix messages in `SQLite`, sealed by `SQLCipher` when it gets a key.
//! That takes one of the `sqlcipher` features of `rusqlite`. The client turns events into
//! [`Document`]s; this crate stores, searches, lists and evicts them.
//!
//! - `store`: the index itself. Outside the web it needs `engine` too.
//! - `engine`: runs the statements. On the web that happens in a worker, which only needs this.
//!
//! Without either, only the types of a query are left.

#![cfg_attr(
    feature = "store",
    expect(
        clippy::missing_errors_doc,
        reason = "every error comes from the database"
    )
)]

#[cfg(all(
    feature = "store",
    not(feature = "engine"),
    not(target_family = "wasm")
))]
compile_error!("outside the web, the `store` feature needs `engine`");

#[cfg(feature = "store")]
mod attachment;
#[cfg(feature = "store")]
mod document;
#[cfg(feature = "store")]
mod exec;
mod filter;
#[cfg(feature = "sql")]
pub mod sql;
#[cfg(feature = "store")]
mod store;
#[cfg(all(feature = "store", target_family = "wasm"))]
pub mod web;

#[cfg(feature = "store")]
pub use attachment::{RoomAttachmentContentView, RoomAttachmentKind, RoomAttachmentView};
#[cfg(feature = "store")]
pub use document::{Document, adopt_edit, contains_link};
#[cfg(all(feature = "store", any(test, feature = "testing")))]
pub use exec::block_on;
#[cfg(feature = "store")]
pub use exec::{Result, SqlError};
#[cfg(feature = "store")]
pub use filter::IndexFilter;
pub use filter::{SearchAttachment, SearchOrder};
#[cfg(all(feature = "store", not(target_family = "wasm")))]
pub use store::Key;
#[cfg(feature = "store")]
pub use store::{
    ApplyEdits, AttachmentPage, ContextLine, DiskParts, Hit, PendingEdit, Removal, RoomTx,
    Snapshot, Stats, Store, Undecrypted, expands,
};
