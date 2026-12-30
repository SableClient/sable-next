use std::collections::BTreeSet;

use matrix_sdk::{Client, HttpResult};
use ruma::api::FeatureFlag;

const MSC4140: &str = "org.matrix.msc4140";
const MSC4140_STABLE: &str = "org.matrix.msc4140.stable";

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct DelayedEventsSupport {
    stable: bool,
    unstable: bool,
}

impl DelayedEventsSupport {
    pub(crate) fn from_features(features: &BTreeSet<FeatureFlag>) -> Self {
        let has = |name: &str| features.iter().any(|feature| feature.as_str() == name);
        Self {
            stable: has(MSC4140_STABLE),
            unstable: has(MSC4140),
        }
    }

    pub(crate) const fn any(self) -> bool {
        self.stable || self.unstable
    }

    /// Listing has no stable endpoint yet (MSC4486), only the unstable one.
    pub(crate) const fn can_list(self) -> bool {
        self.unstable
    }
}

pub(crate) async fn support(client: &Client) -> HttpResult<DelayedEventsSupport> {
    Ok(DelayedEventsSupport::from_features(
        &client.unstable_features().await?,
    ))
}
