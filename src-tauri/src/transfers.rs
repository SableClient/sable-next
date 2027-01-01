//! Android copies each message between the web view and Rust through the Java heap, so large files cross it in pieces and are joined here.

use std::{collections::HashMap, sync::Mutex};

use base64::{Engine as _, engine::general_purpose::STANDARD};
use sable_core::protocol::{RpcCode, RpcError};
use tauri::{State, ipc::Response};

#[derive(Default)]
pub(crate) struct Transfers(Mutex<HashMap<String, Vec<u8>>>);

impl Transfers {
    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<String, Vec<u8>>> {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    pub(crate) fn hold(&self, transfer: String, bytes: Vec<u8>) -> usize {
        let length = bytes.len();
        self.lock().insert(transfer, bytes);
        length
    }

    pub(crate) fn take(&self, transfer: &str) -> Option<Vec<u8>> {
        self.lock().remove(transfer)
    }

    pub(crate) fn clear(&self) {
        self.lock().clear();
    }

    fn append(&self, transfer: String, total: usize, piece: &[u8]) {
        self.lock()
            .entry(transfer)
            .or_insert_with(|| Vec::with_capacity(total))
            .extend_from_slice(piece);
    }

    fn read(&self, transfer: &str, offset: usize, length: usize) -> Option<Vec<u8>> {
        let held = self.lock();
        let rest = held.get(transfer)?.get(offset..)?;
        Some(rest.get(..length).unwrap_or(rest).to_vec())
    }
}

#[tauri::command]
pub(crate) async fn transfer_write(
    transfers: State<'_, Transfers>,
    transfer: String,
    total: usize,
    bytes: String,
) -> Result<(), RpcError> {
    let piece = STANDARD
        .decode(bytes)
        .map_err(|_| RpcError::from(RpcCode::InvalidMedia))?;
    transfers.append(transfer, total, &piece);
    Ok(())
}

#[tauri::command]
pub(crate) async fn transfer_read(
    transfers: State<'_, Transfers>,
    transfer: String,
    offset: usize,
    length: usize,
) -> Result<Response, RpcError> {
    transfers
        .read(&transfer, offset, length)
        .map(Response::new)
        .ok_or_else(|| RpcCode::InvalidMedia.into())
}

#[tauri::command]
pub(crate) async fn transfer_drop(
    transfers: State<'_, Transfers>,
    transfer: String,
) -> Result<(), RpcError> {
    transfers.take(&transfer);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pieces_are_joined_in_order_and_taken_once() {
        let transfers = Transfers::default();
        transfers.append("a".to_owned(), 5, &[1, 2, 3]);
        transfers.append("a".to_owned(), 5, &[4, 5]);
        assert_eq!(transfers.take("a"), Some(vec![1, 2, 3, 4, 5]));
        assert_eq!(transfers.take("a"), None);
    }

    #[test]
    fn reads_stop_at_the_end() {
        let transfers = Transfers::default();
        assert_eq!(transfers.hold("a".to_owned(), vec![1, 2, 3]), 3);
        assert_eq!(transfers.read("a", 0, 2), Some(vec![1, 2]));
        assert_eq!(transfers.read("a", 2, 2), Some(vec![3]));
        assert_eq!(transfers.read("a", 4, 2), None);
        assert_eq!(transfers.read("b", 0, 2), None);
    }
}
