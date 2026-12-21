use sable_model::animation::image_is_animated;

const ANIMATABLE_IMAGES: [&str; 5] = [
    "image/gif",
    "image/png",
    "image/apng",
    "image/webp",
    "image/avif",
];
const ANIMATION_CHECK_MAX_BYTES: usize = 16 * 1024 * 1024;
const HEIC_BRANDS: [&[u8]; 8] = [
    b"heic", b"heix", b"heim", b"heis", b"hevc", b"hevx", b"mif1", b"msf1",
];

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct MediaKind {
    /// `image/heic` for HEIC bytes, else the declared type unless it is missing or generic, then
    /// the sniffed one, or empty.
    pub(crate) mime: String,
    /// `None` when the type cannot animate or the file is too large to check.
    pub(crate) animated: Option<bool>,
}

#[must_use]
pub(crate) fn media_kind(declared: Option<&str>, bytes: &[u8]) -> MediaKind {
    let heic = image_mime(bytes).filter(|mime| *mime == "image/heic");
    let mime = heic
        .or(declared)
        .filter(|mime| !mime.is_empty() && *mime != "application/octet-stream")
        .map(str::to_owned)
        .or_else(|| media_mime(bytes).map(str::to_owned))
        .unwrap_or_default();
    let animated = (ANIMATABLE_IMAGES.contains(&mime.as_str())
        && bytes.len() <= ANIMATION_CHECK_MAX_BYTES)
        .then(|| image_is_animated(bytes))
        .flatten();
    MediaKind { mime, animated }
}

fn container_brand(bytes: &[u8]) -> Option<&[u8]> {
    (bytes.get(4..8) == Some(b"ftyp")).then(|| bytes.get(8..12))?
}

#[must_use]
fn image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Some("image/png");
    }
    if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        return Some("image/jpeg");
    }
    if bytes.starts_with(b"GIF") {
        return Some("image/gif");
    }
    if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        return Some("image/webp");
    }
    match container_brand(bytes) {
        Some(b"avif" | b"avis") => return Some("image/avif"),
        Some(brand) if HEIC_BRANDS.contains(&brand) => return Some("image/heic"),
        _ => {}
    }
    let head = String::from_utf8_lossy(bytes.get(..256).unwrap_or(bytes));
    let head = head.trim_start().to_ascii_lowercase();
    (head.starts_with("<svg") || (head.starts_with("<?xml") && head.contains("<svg")))
        .then_some("image/svg+xml")
}

#[must_use]
fn media_mime(bytes: &[u8]) -> Option<&'static str> {
    if let Some(image) = image_mime(bytes) {
        return Some(image);
    }
    if bytes.starts_with(&[0x1a, 0x45, 0xdf, 0xa3]) {
        return Some("video/webm");
    }
    container_brand(bytes).map(|brand| {
        if brand == b"qt  " {
            "video/quicktime"
        } else {
            "video/mp4"
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sniffs_images_and_videos() {
        assert_eq!(media_mime(b"\x89PNG\r\n\x1a\nrest"), Some("image/png"));
        assert_eq!(media_mime(&[0xff, 0xd8, 0xff, 0xe0]), Some("image/jpeg"));
        assert_eq!(media_mime(b"RIFF\0\0\0\0WEBPVP8 "), Some("image/webp"));
        assert_eq!(media_mime(b"\0\0\0\x18ftypavif"), Some("image/avif"));
        assert_eq!(media_mime(b"\0\0\0\x18ftypheic"), Some("image/heic"));
        assert_eq!(media_mime(b"\0\0\0\x18ftypisom"), Some("video/mp4"));
        assert_eq!(media_mime(b"\0\0\0\x14ftypqt  "), Some("video/quicktime"));
        assert_eq!(
            media_mime(b"  <?xml version=\"1.0\"?><svg>"),
            Some("image/svg+xml")
        );
        assert_eq!(media_mime(b"<html>"), None);
    }

    #[test]
    fn a_declared_type_wins_unless_it_is_generic() {
        let png = b"\x89PNG\r\n\x1a\n";
        assert_eq!(media_kind(Some("image/x-icon"), png).mime, "image/x-icon");
        assert_eq!(
            media_kind(Some("application/octet-stream"), png).mime,
            "image/png"
        );
        assert_eq!(media_kind(None, b"plain text").mime, "");
    }

    #[test]
    fn heic_bytes_are_heic_whatever_was_declared() {
        let heic = b"\0\0\0\x18ftypheic";
        for declared in [Some("image/heif"), Some("image/jpeg"), None] {
            assert_eq!(media_kind(declared, heic).mime, "image/heic");
        }
    }

    #[test]
    fn only_animatable_types_are_checked() {
        assert_eq!(
            media_kind(Some("image/jpeg"), &[0xff, 0xd8, 0xff]).animated,
            None
        );
        assert_eq!(
            media_kind(None, b"GIF89a").animated,
            image_is_animated(b"GIF89a")
        );
    }
}
