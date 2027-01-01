//! Matrix message formatting: Markdown and MFM to Matrix HTML, and that HTML to text or to what a
//! client can safely show, and links to Matrix rooms and users. No I/O and no SDK.

#![cfg_attr(
    feature = "specta",
    allow(
        clippy::zero_sized_map_values,
        reason = "specta types an open JSON object as a map of unknown"
    )
)]

pub mod color;
pub mod datetime;
#[cfg(feature = "display")]
pub mod display;
pub mod html;
pub mod jumbo;
pub mod markdown;
pub mod matrix_link;
pub mod mfm;
pub mod text;
