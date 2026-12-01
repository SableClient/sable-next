Vendored from crates.io wry 0.58.2 (Apache-2.0 OR MIT) with tauri-apps/wry#1856
applied, fixing tauri-apps/wry#1822. Drop once a wry release includes #1856.

#1856 predates upstream's `TaskKeyGuard`, so the port moves the guard into the main-thread
response context.

## Also carried

- Lint fixes for this workspace's warnings: a `rustc-check-cfg` line in build.rs, unused
  imports and `unsafe` blocks in src/wkwebview/mod.rs, and an unused variable in
  src/wkwebview/download.rs.
- Cargo.toml without the upstream examples and readme, plus `dispatch2` for #1856.

A re-vendor has to carry these and the local patches below as well as #1856.

## Local patches with no upstream PR yet

- On Android, an interrupted permission request (empty result) counts as denied instead
  of granted, and a camera capture that the system refuses falls back to the file picker
  (src/android/kotlin/WryActivity.kt, RustWebChromeClient.kt).
- On Android, a video capture or file picker that reports success without returning data
  counts as cancelled instead of crashing (src/android/kotlin/RustWebChromeClient.kt).
