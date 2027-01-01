use matrix_sdk::ruma::serde::Raw;
use serde::Deserialize;
use serde_with::DefaultOnError;

#[serde_with::apply(_ => #[serde_as(deserialize_as = "DefaultOnError")] #[serde(default)])]
#[serde_with::serde_as]
#[derive(Default, Deserialize)]
pub(crate) struct ContentIn {
    #[serde(rename = "m.relates_to")]
    pub(crate) relates_to: Option<RelationIn>,
    pub(crate) shortcode: Option<String>,
}

#[serde_with::apply(_ => #[serde_as(deserialize_as = "DefaultOnError")] #[serde(default)])]
#[serde_with::serde_as]
#[derive(Deserialize)]
pub(crate) struct RelationIn {
    pub(crate) rel_type: Option<String>,
    pub(crate) event_id: Option<String>,
    pub(crate) key: Option<String>,
}

pub(crate) fn can_annotate<T>(event: &Raw<T>) -> bool {
    let content = event
        .get_field::<ContentIn>("content")
        .ok()
        .flatten()
        .unwrap_or_default();
    !matches!(
        content
            .relates_to
            .and_then(|relation| relation.rel_type)
            .as_deref(),
        Some("m.annotation" | "m.replace")
    )
}
