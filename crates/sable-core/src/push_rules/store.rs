use std::sync::Arc;

use matrix_sdk::Client;
use matrix_sdk::event_handler::EventHandlerDropGuard;
use matrix_sdk::ruma::api::client::push::{
    delete_pushrule, set_pushrule, set_pushrule_actions, set_pushrule_enabled,
};
use matrix_sdk::ruma::api::error::ErrorKind;
use matrix_sdk::ruma::events::GlobalAccountDataEventType;
use matrix_sdk::ruma::events::push_rules::{PushRulesEvent, PushRulesEventContent};
use matrix_sdk::ruma::push::{Action, NewPushRule, RuleKind, Ruleset};
use matrix_sdk::ruma::serde::Raw;
use tokio::sync::broadcast;

use super::pushes_every_encrypted_event;
use crate::errors::{CoreError, ReportExt};

const FETCH_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(3);

async fn stored_ruleset(client: &Client) -> Option<Ruleset> {
    let account = client.account();
    let raw: Raw<PushRulesEventContent> = match account.account_data().await {
        Ok(Some(raw)) => raw,
        _ => matrix_sdk::timeout::timeout(
            account.fetch_account_data(GlobalAccountDataEventType::PushRules),
            FETCH_TIMEOUT,
        )
        .await
        .ok()?
        .ok()??
        .cast_unchecked(),
    };
    lenient_ruleset(raw.deserialize_as_unchecked().ok()?)
}

pub(super) fn lenient_ruleset(mut content: serde_json::Value) -> Option<Ruleset> {
    let conditions = content
        .get_mut("global")?
        .as_object_mut()?
        .values_mut()
        .filter_map(serde_json::Value::as_array_mut)
        .flatten()
        .filter_map(|rule| rule.get_mut("conditions")?.as_array_mut())
        .flatten()
        .filter_map(serde_json::Value::as_object_mut);
    for condition in conditions {
        if condition.get("kind").and_then(serde_json::Value::as_str) == Some("event_match") {
            condition
                .entry("pattern")
                .or_insert_with(|| serde_json::Value::String(String::new()));
        }
    }
    serde_json::from_value::<PushRulesEventContent>(content)
        .ok()
        .map(|parsed| parsed.global)
}

pub struct PushRules {
    client: Client,
    rules: Arc<parking_lot::RwLock<Ruleset>>,
    changes: broadcast::Sender<()>,
    _handler: EventHandlerDropGuard,
}

impl PushRules {
    #[cfg_attr(
        target_family = "wasm",
        expect(
            clippy::arc_with_non_send_sync,
            reason = "the WASM core is single-threaded"
        )
    )]
    pub async fn load(client: &Client) -> Arc<Self> {
        let initial = stored_ruleset(client).await.unwrap_or_else(|| {
            client
                .user_id()
                .map_or_else(Ruleset::new, Ruleset::server_default)
        });
        let rules = Arc::new(parking_lot::RwLock::new(initial));
        let changes = broadcast::Sender::new(16);
        let handle = client.add_event_handler({
            let rules = rules.clone();
            let changes = changes.clone();
            move |event: Raw<PushRulesEvent>| {
                let rules = rules.clone();
                let changes = changes.clone();
                async move {
                    let Some(global) = event
                        .get_field::<serde_json::Value>("content")
                        .ok()
                        .flatten()
                        .and_then(lenient_ruleset)
                    else {
                        return;
                    };
                    *rules.write() = global;
                    let _ = changes.send(());
                }
            }
        });

        Arc::new(Self {
            client: client.clone(),
            rules,
            changes,
            _handler: client.event_handler_drop_guard(handle),
        })
    }

    #[must_use]
    pub fn snapshot(&self) -> Ruleset {
        self.rules.read().clone()
    }

    #[must_use]
    pub fn pushes_every_encrypted_event(&self) -> bool {
        pushes_every_encrypted_event(&self.rules.read())
    }

    #[must_use]
    pub fn subscribe(&self) -> broadcast::Receiver<()> {
        self.changes.subscribe()
    }

    /// # Errors
    ///
    /// When the server rejects a write.
    pub async fn apply(&self, writes: Vec<RuleWrite>) -> Result<(), CoreError> {
        let planned = writes.len();
        let mut result = Ok(());
        let mut applied = 0_usize;
        for write in writes {
            if let Err(error) = self.send(&write).await {
                result = Err(error);
                break;
            }
            write.apply_to(&mut self.rules.write());
            applied += 1;
        }
        if applied > 0 {
            let _ = self.changes.send(());
        }
        match &result {
            Ok(()) if planned > 0 => tracing::info!(planned, "push rule changes applied"),
            Ok(()) => {}
            Err(error) => tracing::warn!(planned, applied, %error, "push rule changes failed"),
        }
        result
    }

    async fn send(&self, write: &RuleWrite) -> Result<(), CoreError> {
        let sent = match write.clone() {
            RuleWrite::Put(rule) => self
                .client
                .send(set_pushrule::v3::Request::new(rule))
                .await
                .map(|_| ()),
            RuleWrite::Actions {
                kind,
                rule_id,
                actions,
            } => self
                .client
                .send(set_pushrule_actions::v3::Request::new(
                    kind, rule_id, actions,
                ))
                .await
                .map(|_| ()),
            RuleWrite::Enabled {
                kind,
                rule_id,
                enabled,
            } => self
                .client
                .send(set_pushrule_enabled::v3::Request::new(
                    kind, rule_id, enabled,
                ))
                .await
                .map(|_| ()),
            RuleWrite::Delete { kind, rule_id } => {
                match self
                    .client
                    .send(delete_pushrule::v3::Request::new(kind, rule_id))
                    .await
                {
                    Err(error) if error.client_api_error_kind() == Some(&ErrorKind::NotFound) => {
                        Ok(())
                    }
                    other => other.map(|_| ()),
                }
            }
        };
        sent.backend()
    }
}

#[derive(Debug, Clone)]
pub enum RuleWrite {
    Put(NewPushRule),
    Actions {
        kind: RuleKind,
        rule_id: String,
        actions: Vec<Action>,
    },
    Enabled {
        kind: RuleKind,
        rule_id: String,
        enabled: bool,
    },
    Delete {
        kind: RuleKind,
        rule_id: String,
    },
}

impl RuleWrite {
    pub(super) fn enabled_with(kind: RuleKind, rule_id: String, actions: Vec<Action>) -> [Self; 2] {
        [
            Self::Actions {
                kind: kind.clone(),
                rule_id: rule_id.clone(),
                actions,
            },
            Self::Enabled {
                kind,
                rule_id,
                enabled: true,
            },
        ]
    }

    /// The next `m.push_rules` sync replaces the whole ruleset, so a write the
    /// local copy rejects is only stale until then.
    pub(super) fn apply_to(self, rules: &mut Ruleset) {
        let result = match self {
            Self::Put(rule) => rules.insert(rule, None, None).map_err(|e| e.to_string()),
            Self::Actions {
                kind,
                rule_id,
                actions,
            } => rules
                .set_actions(kind, rule_id, actions)
                .map_err(|e| e.to_string()),
            Self::Enabled {
                kind,
                rule_id,
                enabled,
            } => rules
                .set_enabled(kind, rule_id, enabled)
                .map_err(|e| e.to_string()),
            Self::Delete { kind, rule_id } => {
                rules.remove(kind, rule_id).map_err(|e| e.to_string())
            }
        };
        if let Err(error) = result {
            tracing::warn!(%error, "push rule write not applied to the local copy");
        }
    }
}
