//! Every HTML string the UI renders comes from here.

use std::sync::LazyLock;

use matrix_markup::display::Renderer;
pub use matrix_markup::display::{strip_profile_fallback_body, strip_profile_fallback_html};
pub use matrix_markup::html::{
    PreviewEmote, link_scheme_allowed, preview, preview_body, preview_emotes,
};

static RENDERER: LazyLock<Renderer> =
    LazyLock::new(|| Renderer::new(&["tauri://localhost/", "sable-app://app/"]));

#[must_use]
pub fn display_html(body: &str, formatted: Option<&str>) -> String {
    RENDERER.display_html(body, formatted)
}

#[must_use]
pub fn html_only_text(formatted: &str) -> Vec<String> {
    RENDERER.html_only_text(formatted)
}

#[cfg(test)]
mod tests {
    use rstest::rstest;

    use super::display_html;

    #[rstest]
    #[case("tauri://localhost/room", true)]
    #[case("sable-app://app/room", true)]
    #[case("tauri://elsewhere/room", false)]
    #[case("sable-app://elsewhere/room", false)]
    fn links_to_the_app_itself_work(#[case] link: &str, #[case] works: bool) {
        let html = display_html("", Some(&format!("<a href=\"{link}\">room</a>")));
        assert_eq!(html.contains(link), works, "{html}");
    }
}
