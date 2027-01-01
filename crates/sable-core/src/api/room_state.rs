use matrix_sdk::ruma::OwnedRoomId;
use matrix_sdk::ruma::api::client::state::get_state_events;
use matrix_sdk::ruma::events::room::topic::RoomTopicEventContent;
use sable_macros::rpc;
use sable_model::bot_commands::BotCommand;
use serde::Serialize;

use super::Json;
use crate::media::mxc_uri;
use crate::protocol::{
    AbbreviationView, HistoryVisibilityView, JoinRuleView, PresenceHintView, RoomRulesSettingsView,
    RoomRulesView, RoomStateEventView, RpcError,
};
use crate::{ResultExt, SignedIn, account_data};

pub use crate::bridge_badges_view::SubscribeBridgeBadgesOk;
pub use crate::room_rules::SetRulesParams;
pub use crate::room_settings::{
    EnableEncryptionParams, SetHistoryVisibilityParams, SetMemberListThresholdParams,
    UpdateServerAclParams,
};
pub use crate::rules_view::SubscribeRulesOk;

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

#[rpc]
async fn set_name(
    session: &SignedIn,
    room_id: OwnedRoomId,
    #[serde(default)] name: Option<String>,
) -> Result<(), RpcError> {
    // The spec clears a name with an empty one.
    session
        .room(&room_id)?
        .set_name(name.unwrap_or_default())
        .await
        .or_failed(session.core(), "set_room_name")?;
    Ok(())
}

pub(crate) fn topic_content(topic: &str) -> RoomTopicEventContent {
    match sable_model::markdown::markdown_to_content(topic, &[], None, true).formatted_body {
        Some(html) => RoomTopicEventContent::html(topic, html),
        None => RoomTopicEventContent::new(topic.to_owned()),
    }
}

#[rpc]
async fn set_topic(
    session: &SignedIn,
    room_id: OwnedRoomId,
    topic: String,
) -> Result<(), RpcError> {
    session
        .room(&room_id)?
        .send_state_event(topic_content(&topic))
        .await
        .or_failed(session.core(), "set_room_topic")?;
    Ok(())
}

#[rpc]
async fn set_avatar(
    session: &SignedIn,
    room_id: OwnedRoomId,
    #[serde(default)] url: Option<String>,
) -> Result<(), RpcError> {
    let room = session.room(&room_id)?;

    match url {
        Some(url) => {
            room.set_avatar_url(&mxc_uri(&url)?, None)
                .await
                .or_failed(session.core(), "set_room_avatar")?;
        }
        // State cannot be deleted, so empty content is the removal.
        None => {
            room.remove_avatar()
                .await
                .or_failed(session.core(), "clear_room_avatar")?;
        }
    }

    Ok(())
}

#[rpc]
async fn set_join_rule(
    session: &SignedIn,
    room_id: OwnedRoomId,
    rule: JoinRuleView,
) -> Result<(), RpcError> {
    session.set_room_join_rule(&room_id, rule).await
}

#[rpc]
async fn history_visibility(
    session: &SignedIn,
    room_id: OwnedRoomId,
) -> Result<HistoryVisibilityView, RpcError> {
    session.history_visibility(&room_id).await
}

#[rpc]
async fn set_history_visibility(
    session: &SignedIn,
    params: SetHistoryVisibilityParams,
) -> Result<(), RpcError> {
    session.set_history_visibility(params).await
}

#[rpc]
async fn enable_encryption(
    session: &SignedIn,
    params: EnableEncryptionParams,
) -> Result<(), RpcError> {
    session.enable_encryption(params).await
}

#[rpc]
async fn banner(session: &SignedIn, room_id: OwnedRoomId) -> Result<Option<String>, RpcError> {
    session.room_banner(&room_id).await
}

#[rpc]
async fn set_banner(
    session: &SignedIn,
    room_id: OwnedRoomId,
    #[serde(default)] url: Option<String>,
) -> Result<(), RpcError> {
    session.set_room_banner(room_id, url.as_deref()).await
}

#[derive(Debug, Serialize)]
#[sable_macros::wire(inline)]
#[serde(transparent)]
pub struct MemberListThresholdOk(pub Option<i64>);

/// The power level from which members are listed whatever their presence.
#[rpc]
async fn member_list_threshold(
    session: &SignedIn,
    room_id: OwnedRoomId,
) -> Result<MemberListThresholdOk, RpcError> {
    session
        .member_list_threshold(&room_id)
        .await
        .map(MemberListThresholdOk)
}

#[rpc]
async fn set_member_list_threshold(
    session: &SignedIn,
    params: SetMemberListThresholdParams,
) -> Result<(), RpcError> {
    session.set_member_list_threshold(params).await
}

#[rpc]
async fn presence_hint(
    session: &SignedIn,
    room_id: OwnedRoomId,
) -> Result<PresenceHintView, RpcError> {
    session.presence_hint(&room_id).await
}

#[rpc]
async fn set_presence_hint(
    session: &SignedIn,
    room_id: OwnedRoomId,
    hint: PresenceHintView,
) -> Result<(), RpcError> {
    session.set_presence_hint(room_id, hint).await
}

#[rpc]
async fn update_server_acl(
    session: &SignedIn,
    params: UpdateServerAclParams,
) -> Result<(), RpcError> {
    session.update_server_acl(&params).await
}

#[rpc]
async fn abbreviations(
    session: &SignedIn,
    room_id: OwnedRoomId,
) -> Result<Vec<AbbreviationView>, RpcError> {
    session.room_abbreviations(&room_id).await
}

#[rpc]
async fn set_abbreviations(
    session: &SignedIn,
    room_id: OwnedRoomId,
    entries: Vec<AbbreviationView>,
) -> Result<(), RpcError> {
    session.set_room_abbreviations(room_id, &entries).await
}

#[rpc]
async fn event(
    session: &SignedIn,
    room_id: OwnedRoomId,
    event_type: String,
    state_key: String,
) -> Result<Option<Json>, RpcError> {
    session
        .room_state_event_content(room_id, event_type, state_key)
        .await
        .map(|content| content.map(Json))
}

#[rpc]
async fn events(
    session: &SignedIn,
    room_id: OwnedRoomId,
    event_type: String,
) -> Result<Vec<RoomStateEventView>, RpcError> {
    session.room_state_events(&room_id, &event_type).await
}

#[rpc]
async fn events_raw(
    session: &SignedIn,
    room_id: OwnedRoomId,
    event_type: String,
    #[serde(default)] state_key: Option<String>,
) -> Result<Vec<Json>, RpcError> {
    session
        .room_state_events_raw(&room_id, &event_type, state_key.as_deref())
        .await
        .map(|events| events.into_iter().map(Json).collect())
}

#[rpc]
async fn full_state(session: &SignedIn, room_id: OwnedRoomId) -> Result<Vec<Json>, RpcError> {
    let client = session.client();
    let response = client
        .send(get_state_events::v3::Request::new(room_id))
        .await
        .or_failed(session.core(), "room_full_state")?;
    Ok(response
        .room_state
        .iter()
        .filter_map(|raw| raw.deserialize_as::<serde_json::Value>().ok())
        .map(Json)
        .collect())
}

#[rpc]
async fn rules(
    session: &SignedIn,
    room_id: OwnedRoomId,
) -> Result<Option<RoomRulesView>, RpcError> {
    session.room_rules(&room_id).await
}

/// Closed with `timeline.unsubscribe`.
#[rpc]
async fn subscribe_rules(
    session: &SignedIn,
    room_id: OwnedRoomId,
) -> Result<SubscribeRulesOk, RpcError> {
    session.subscribe_rules(room_id).await
}

/// Closed with `timeline.unsubscribe`.
#[rpc]
async fn subscribe_bridge_badges(
    session: &SignedIn,
    room_id: OwnedRoomId,
) -> Result<SubscribeBridgeBadgesOk, RpcError> {
    session.subscribe_bridge_badges(room_id).await
}

/// `room_id` is the view's `source_room_id` and `version` the one it showed.
#[rpc]
async fn accept_rules(
    session: &SignedIn,
    room_id: OwnedRoomId,
    version: i64,
) -> Result<(), RpcError> {
    session.accept_room_rules(room_id, version).await
}

#[rpc]
async fn own_rules(
    session: &SignedIn,
    room_id: OwnedRoomId,
) -> Result<RoomRulesSettingsView, RpcError> {
    session.room_rules_settings(&room_id).await
}

#[rpc]
async fn set_rules(session: &SignedIn, params: SetRulesParams) -> Result<(), RpcError> {
    session.set_room_rules(&params).await
}

/// Escape hatch for unmodelled state. `content` is validated only by the
/// server, so prefer a typed command.
#[rpc]
async fn send_event(
    session: &SignedIn,
    room_id: OwnedRoomId,
    event_type: String,
    state_key: String,
    content: serde_json::Value,
) -> Result<String, RpcError> {
    session
        .send_state(room_id, &event_type, &state_key, &content)
        .await
        .map(|event_id| event_id.to_string())
}

#[rpc]
async fn account_data(
    session: &SignedIn,
    room_id: OwnedRoomId,
    event_type: String,
) -> Result<Option<Json>, RpcError> {
    let room = session.room(&room_id)?;
    let event = session
        .core()
        .with_open_stores(async || room.account_data(event_type.into()).await)
        .await
        .or_failed(session.core(), "room_account_data")?;

    Ok(event
        .and_then(|raw| raw.get_field::<serde_json::Value>("content").ok().flatten())
        .map(Json))
}

#[rpc]
async fn account_data_types(
    session: &SignedIn,
    room_id: OwnedRoomId,
) -> Result<Vec<String>, RpcError> {
    let client = session.client();
    let types = account_data::room_server_types(client, &room_id, session.sync_presence().await)
        .await
        .or_failed(session.core(), "room_account_data_types")?;
    Ok(types.into_iter().collect())
}

#[rpc]
async fn set_account_data(
    session: &SignedIn,
    room_id: OwnedRoomId,
    event_type: String,
    content: serde_json::Value,
) -> Result<(), RpcError> {
    session
        .put_room_account_data(
            &session.room(&room_id)?,
            &event_type,
            &content,
            "set_room_account_data",
        )
        .await
}

#[rpc]
async fn account_data_raw(
    session: &SignedIn,
    room_id: OwnedRoomId,
    event_type: String,
) -> Result<Option<Json>, RpcError> {
    session
        .room_account_data_raw(&room_id, &event_type)
        .await
        .map(|content| content.map(Json))
}

/// A custom widget whose URL is given the template variables hosts fill in.
#[rpc]
async fn add_widget(
    session: &SignedIn,
    room_id: OwnedRoomId,
    name: String,
    url: String,
) -> Result<String, RpcError> {
    session.add_room_widget(room_id, &name, &url).await
}

#[rpc]
async fn remove_widget(
    session: &SignedIn,
    room_id: OwnedRoomId,
    widget_id: String,
) -> Result<(), RpcError> {
    session.remove_room_widget(room_id, &widget_id).await
}

#[rpc]
async fn bot_commands(
    session: &SignedIn,
    room_id: OwnedRoomId,
) -> Result<Vec<BotCommand>, RpcError> {
    let client = session.client();
    let room = session.room(&room_id)?;
    let mut commands = session
        .core()
        .bot_commands_for(client, &room)
        .await
        .or_failed(session.core(), "bot_commands")?;
    let nicknames = session.core().nicknames();
    for command in &mut commands {
        nicknames.apply_bot(command);
    }
    Ok(commands)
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
