
use matrix_sdk::ruma::OwnedRoomId;
use matrix_sdk::ruma::api::client::state::get_state_events;
use matrix_sdk::ruma::events::room::avatar::RoomAvatarEventContent;
use matrix_sdk::ruma::events::room::topic::RoomTopicEventContent;
use serde::Serialize;
use sable_model::bot_commands::BotCommand;

use super::{SessionHandler, Json};
use crate::protocol::{AbbreviationView, RpcError, SubscriptionId, HistoryVisibilityView, PresenceHintView, JoinRuleView, RoomRulesSettingsView, RoomRulesView, RoomStateEventView};
use crate::{ResultExt, account_data, SignedIn};
use crate::media::mxc_uri;
use crate::room_rules::RulesEdit;
use crate::room_settings::AclEdit;

domain! {
    set_name,
    set_topic,
    set_avatar,
    set_join_rule,
    history_visibility,
    set_history_visibility,
    enable_encryption,
    banner,
    set_banner,
    member_list_threshold,
    set_member_list_threshold,
    presence_hint,
    set_presence_hint,
    update_server_acl,
    abbreviations,
    set_abbreviations,
    rules,
    subscribe_rules,
    subscribe_bridge_badges,
    accept_rules,
    own_rules,
    set_rules,
    event,
    events,
    events_raw,
    full_state,
    send_event,
    account_data,
    account_data_types,
    set_account_data,
    account_data_raw,
    add_widget,
    remove_widget,
    bot_commands,
}

#[sable_macros::wire(params)]
pub struct SetNameParams {
    pub room_id: OwnedRoomId,
    #[serde(default)]
    pub name: Option<String>,
}

impl SessionHandler for SetNameParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        // The spec clears a name with an empty one.
        session.room(&self.room_id)?
            .set_name(self.name.unwrap_or_default())
            .await
            .or_failed(session.core(), "set_room_name")?;
        Ok(())
    }
}

#[sable_macros::wire(params)]
pub struct SetTopicParams {
    pub room_id: OwnedRoomId,
    pub topic: String,
}

pub(crate) fn topic_content(topic: &str) -> RoomTopicEventContent {
    match sable_model::markdown::markdown_to_content(topic, &[], None, true).formatted_body {
        Some(html) => RoomTopicEventContent::html(topic, html),
        None => RoomTopicEventContent::new(topic.to_owned()),
    }
}

impl SessionHandler for SetTopicParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        session.room(&self.room_id)?
            .send_state_event(topic_content(&self.topic))
            .await
            .or_failed(session.core(), "set_room_topic")?;
        Ok(())
    }
}

#[sable_macros::wire(params)]
pub struct SetAvatarParams {
    pub room_id: OwnedRoomId,
    #[serde(default)]
    pub url: Option<String>,
}

impl SessionHandler for SetAvatarParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        let room = session.room(&self.room_id)?;

        match self.url {
            Some(url) => {
                room.set_avatar_url(&mxc_uri(&url)?, None)
                    .await
                    .or_failed(session.core(), "set_room_avatar")?;
            }
            // State cannot be deleted, so empty content is the removal.
            None => {
                room.send_state_event(RoomAvatarEventContent::new())
                    .await
                    .or_failed(session.core(), "clear_room_avatar")?;
            }
        }

        Ok(())
    }
}

#[sable_macros::wire(params)]
pub struct SetJoinRuleParams {
    pub room_id: OwnedRoomId,
    pub rule: JoinRuleView,
}

impl SessionHandler for SetJoinRuleParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        session.set_room_join_rule(&self.room_id, self.rule).await
    }
}

#[sable_macros::wire(params)]
pub struct HistoryVisibilityParams {
    pub room_id: OwnedRoomId,
}

impl SessionHandler for HistoryVisibilityParams {
    type Ok = HistoryVisibilityView;

    async fn run(self, session: &SignedIn) -> Result<HistoryVisibilityView, RpcError> {
        session.history_visibility(&self.room_id).await
    }
}

#[sable_macros::wire(params)]
pub struct SetHistoryVisibilityParams {
    pub room_id: OwnedRoomId,
    pub visibility: HistoryVisibilityView,
}

impl SessionHandler for SetHistoryVisibilityParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        session.set_history_visibility(self)
            .await
    }
}

/// Cannot be undone.
#[sable_macros::wire(params)]
pub struct EnableEncryptionParams {
    pub room_id: OwnedRoomId,
}

impl SessionHandler for EnableEncryptionParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        session.enable_encryption(self).await
    }
}

#[sable_macros::wire(params)]
pub struct BannerParams {
    pub room_id: OwnedRoomId,
}

impl SessionHandler for BannerParams {
    type Ok = Option<String>;

    async fn run(self, session: &SignedIn) -> Result<Option<String>, RpcError> {
        session.room_banner(&self.room_id).await
    }
}

#[sable_macros::wire(params)]
pub struct SetBannerParams {
    pub room_id: OwnedRoomId,
    #[serde(default)]
    pub url: Option<String>,
}

impl SessionHandler for SetBannerParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        session.set_room_banner(self.room_id, self.url.as_deref())
            .await
    }
}

/// The power level from which members are listed whatever their presence.
#[sable_macros::wire(params)]
pub struct MemberListThresholdParams {
    pub room_id: OwnedRoomId,
}

#[derive(Debug, Serialize)]
#[sable_macros::wire(inline)]
#[serde(transparent)]
pub struct MemberListThresholdOk(
    pub  Option<i64>,
);

impl SessionHandler for MemberListThresholdParams {
    type Ok = MemberListThresholdOk;

    async fn run(self, session: &SignedIn) -> Result<MemberListThresholdOk, RpcError> {
        session.member_list_threshold(&self.room_id)
            .await
            .map(MemberListThresholdOk)
    }
}

#[sable_macros::wire(params)]
pub struct SetMemberListThresholdParams {
    pub room_id: OwnedRoomId,
    #[serde(default)]
    pub always_listed_from: Option<i64>,
}

impl SessionHandler for SetMemberListThresholdParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        session.set_member_list_threshold(self)
            .await
    }
}

#[sable_macros::wire(params)]
pub struct PresenceHintParams {
    pub room_id: OwnedRoomId,
}

impl SessionHandler for PresenceHintParams {
    type Ok = PresenceHintView;

    async fn run(self, session: &SignedIn) -> Result<PresenceHintView, RpcError> {
        session.presence_hint(&self.room_id).await
    }
}

#[sable_macros::wire(params)]
pub struct SetPresenceHintParams {
    pub room_id: OwnedRoomId,
    pub hint: PresenceHintView,
}

impl SessionHandler for SetPresenceHintParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        session.set_presence_hint(self.room_id, self.hint).await
    }
}

/// Server globs to add to and remove from each list.
#[sable_macros::wire(params)]
pub struct UpdateServerAclParams {
    pub room_id: OwnedRoomId,
    pub allow: Vec<String>,
    pub deny: Vec<String>,
    pub remove_allow: Vec<String>,
    pub remove_deny: Vec<String>,
}

impl SessionHandler for UpdateServerAclParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        let edit = AclEdit {
            allow: self.allow,
            deny: self.deny,
            remove_allow: self.remove_allow,
            remove_deny: self.remove_deny,
        };
        session.update_server_acl(self.room_id, &edit).await
    }
}

#[sable_macros::wire(params)]
pub struct AbbreviationsParams {
    pub room_id: OwnedRoomId,
}

impl SessionHandler for AbbreviationsParams {
    type Ok = Vec<AbbreviationView>;

    async fn run(self, session: &SignedIn) -> Result<Vec<AbbreviationView>, RpcError> {
        session.room_abbreviations(&self.room_id).await
    }
}

#[sable_macros::wire(params)]
pub struct SetAbbreviationsParams {
    pub room_id: OwnedRoomId,
    pub entries: Vec<AbbreviationView>,
}

impl SessionHandler for SetAbbreviationsParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        session.set_room_abbreviations(self.room_id, &self.entries)
            .await
    }
}

#[sable_macros::wire(params)]
pub struct EventParams {
    pub room_id: OwnedRoomId,
    pub event_type: String,
    pub state_key: String,
}

impl SessionHandler for EventParams {
    type Ok = Option<Json>;

    async fn run(self, session: &SignedIn) -> Result<Option<Json>, RpcError> {
        session.room_state_event_content(self.room_id, self.event_type, self.state_key)
            .await
            .map(|content| content.map(Json))
    }
}

#[sable_macros::wire(params)]
pub struct EventsParams {
    pub room_id: OwnedRoomId,
    pub event_type: String,
}

impl SessionHandler for EventsParams {
    type Ok = Vec<RoomStateEventView>;

    async fn run(self, session: &SignedIn) -> Result<Vec<RoomStateEventView>, RpcError> {
        session.room_state_events(&self.room_id, &self.event_type)
            .await
    }
}

#[sable_macros::wire(params)]
pub struct EventsRawParams {
    pub room_id: OwnedRoomId,
    pub event_type: String,
    #[serde(default)]
    pub state_key: Option<String>,
}

impl SessionHandler for EventsRawParams {
    type Ok = Vec<Json>;

    async fn run(self, session: &SignedIn) -> Result<Vec<Json>, RpcError> {
        session.room_state_events_raw(&self.room_id, &self.event_type, self.state_key.as_deref())
            .await
            .map(|events| events.into_iter().map(Json).collect())
    }
}

#[sable_macros::wire(params)]
pub struct FullStateParams {
    pub room_id: OwnedRoomId,
}

impl SessionHandler for FullStateParams {
    type Ok = Vec<Json>;

    async fn run(self, session: &SignedIn) -> Result<Vec<Json>, RpcError> {
        let client = session.client();
        let response = client
            .send(get_state_events::v3::Request::new(self.room_id))
            .await
            .or_failed(session.core(), "room_full_state")?;
        Ok(response
            .room_state
            .iter()
            .filter_map(|raw| raw.deserialize_as::<serde_json::Value>().ok())
            .map(Json)
            .collect())
    }
}

#[sable_macros::wire(params)]
pub struct RulesParams {
    pub room_id: OwnedRoomId,
}

impl SessionHandler for RulesParams {
    type Ok = Option<RoomRulesView>;

    async fn run(self, session: &SignedIn) -> Result<Option<RoomRulesView>, RpcError> {
        session.room_rules(&self.room_id).await
    }
}

/// Closed with `timeline.unsubscribe`.
#[sable_macros::wire(params)]
pub struct SubscribeRulesParams {
    pub room_id: OwnedRoomId,
}

/// Later changes arrive as `room_rules_view` events for `subscription`.
#[derive(Debug, Serialize)]
#[sable_macros::wire(inline)]
pub struct SubscribeRulesOk {
    pub subscription: SubscriptionId,
    pub rules: Option<RoomRulesView>,
}

impl SessionHandler for SubscribeRulesParams {
    type Ok = SubscribeRulesOk;

    async fn run(self, session: &SignedIn) -> Result<SubscribeRulesOk, RpcError> {
        session.subscribe_rules(self.room_id).await
    }
}

/// Closed with `timeline.unsubscribe`.
#[sable_macros::wire(params)]
pub struct SubscribeBridgeBadgesParams {
    pub room_id: OwnedRoomId,
}

/// Later changes arrive as `space_bridge_badges_view` events for `subscription`.
#[derive(Debug, Serialize)]
#[sable_macros::wire(inline)]
pub struct SubscribeBridgeBadgesOk {
    pub subscription: SubscriptionId,
    pub hidden: bool,
}

impl SessionHandler for SubscribeBridgeBadgesParams {
    type Ok = SubscribeBridgeBadgesOk;

    async fn run(self, session: &SignedIn) -> Result<SubscribeBridgeBadgesOk, RpcError> {
        session.subscribe_bridge_badges(self.room_id).await
    }
}

/// `room_id` is the view's `source_room_id` and `version` the one it showed.
#[sable_macros::wire(params)]
pub struct AcceptRulesParams {
    pub room_id: OwnedRoomId,
    pub version: i64,
}

impl SessionHandler for AcceptRulesParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        session.accept_room_rules(self.room_id, self.version).await
    }
}

#[sable_macros::wire(params)]
pub struct OwnRulesParams {
    pub room_id: OwnedRoomId,
}

impl SessionHandler for OwnRulesParams {
    type Ok = RoomRulesSettingsView;

    async fn run(self, session: &SignedIn) -> Result<RoomRulesSettingsView, RpcError> {
        session.room_rules_settings(&self.room_id).await
    }
}

/// An empty `body` removes the rules. `notify` asks members to accept again.
#[sable_macros::wire(params)]
pub struct SetRulesParams {
    pub room_id: OwnedRoomId,
    pub body: String,
    #[serde(default)]
    pub formatted: Option<String>,
    pub require_acceptance: bool,
    #[serde(default)]
    pub delegate_to: Option<OwnedRoomId>,
    pub notify: bool,
}

impl SessionHandler for SetRulesParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        let edit = RulesEdit {
            body: self.body,
            formatted: self.formatted,
            require_acceptance: self.require_acceptance,
            delegate_to: self.delegate_to,
            notify: self.notify,
        };
        session.set_room_rules(self.room_id, &edit).await
    }
}

/// Escape hatch for unmodelled state. `content` is validated only by the
/// server, so prefer a typed command.
#[sable_macros::wire(params)]
pub struct SendEventParams {
    pub room_id: OwnedRoomId,
    pub event_type: String,
    pub state_key: String,
    pub content: serde_json::Value,
}

impl SessionHandler for SendEventParams {
    type Ok = String;

    async fn run(self, session: &SignedIn) -> Result<String, RpcError> {
        session.send_state(self.room_id, &self.event_type, &self.state_key, &self.content)
            .await
            .map(|event_id| event_id.to_string())
    }
}

#[sable_macros::wire(params)]
pub struct AccountDataParams {
    pub room_id: OwnedRoomId,
    pub event_type: String,
}

impl SessionHandler for AccountDataParams {
    type Ok = Option<Json>;

    async fn run(self, session: &SignedIn) -> Result<Option<Json>, RpcError> {
        let room = session.room(&self.room_id)?;
        let event = session
            .core().with_open_stores(async || room.account_data(self.event_type.into()).await)
            .await
            .or_failed(session.core(), "room_account_data")?;

        Ok(event
            .and_then(|raw| raw.get_field::<serde_json::Value>("content").ok().flatten())
            .map(Json))
    }
}

#[sable_macros::wire(params)]
pub struct AccountDataTypesParams {
    pub room_id: OwnedRoomId,
}

impl SessionHandler for AccountDataTypesParams {
    type Ok = Vec<String>;

    async fn run(self, session: &SignedIn) -> Result<Vec<String>, RpcError> {
        let client = session.client();
        let types = account_data::room_server_types(
            client,
            &self.room_id,
            session.sync_presence().await,
        )
        .await
        .or_failed(session.core(), "room_account_data_types")?;
        Ok(types.into_iter().collect())
    }
}

#[sable_macros::wire(params)]
pub struct SetAccountDataParams {
    pub room_id: OwnedRoomId,
    pub event_type: String,
    pub content: serde_json::Value,
}

impl SessionHandler for SetAccountDataParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        session
            .put_room_account_data(
                &session.room(&self.room_id)?,
                &self.event_type,
                &self.content,
                "set_room_account_data",
            )
            .await
    }
}

#[sable_macros::wire(params)]
pub struct AccountDataRawParams {
    pub room_id: OwnedRoomId,
    pub event_type: String,
}

impl SessionHandler for AccountDataRawParams {
    type Ok = Option<Json>;

    async fn run(self, session: &SignedIn) -> Result<Option<Json>, RpcError> {
        session.room_account_data_raw(&self.room_id, &self.event_type)
            .await
            .map(|content| content.map(Json))
    }
}

/// A custom widget whose URL is given the template variables hosts fill in.
#[sable_macros::wire(params)]
pub struct AddWidgetParams {
    pub room_id: OwnedRoomId,
    pub name: String,
    pub url: String,
}

impl SessionHandler for AddWidgetParams {
    type Ok = String;

    async fn run(self, session: &SignedIn) -> Result<String, RpcError> {
        session.add_room_widget(self.room_id, &self.name, &self.url)
            .await
    }
}

#[sable_macros::wire(params)]
pub struct RemoveWidgetParams {
    pub room_id: OwnedRoomId,
    pub widget_id: String,
}

impl SessionHandler for RemoveWidgetParams {
    type Ok = ();

    async fn run(self, session: &SignedIn) -> Result<(), RpcError> {
        session.remove_room_widget(self.room_id, &self.widget_id)
            .await
    }
}

#[sable_macros::wire(params)]
pub struct BotCommandsParams {
    pub room_id: OwnedRoomId,
}

impl SessionHandler for BotCommandsParams {
    type Ok = Vec<BotCommand>;

    async fn run(self, session: &SignedIn) -> Result<Vec<BotCommand>, RpcError> {
        let client = session.client();
        let room = session.room(&self.room_id)?;
        let mut commands = session
            .core().bot_commands_for(client, &room)
            .await
            .or_failed(session.core(), "bot_commands")?;
        let nicknames = session.core().nicknames();
        for command in &mut commands {
            nicknames.apply_bot(command);
        }
        Ok(commands)
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::topic_content;

    #[test]
    fn a_formatted_topic_carries_html_beside_its_plain_text() {
        assert_eq!(
            serde_json::to_value(topic_content("**Rules** at https://example.org")).unwrap(),
            json!({
                "topic": "**Rules** at https://example.org",
                "m.topic": { "m.text": [
                    { "mimetype": "text/html", "body": "<strong>Rules</strong> at https://example.org" },
                    { "body": "**Rules** at https://example.org" },
                ] },
            })
        );
    }
}
