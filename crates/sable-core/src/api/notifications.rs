use crate::errors::CoreResultExt as _;
use std::sync::Arc;
use std::sync::atomic::Ordering;

use matrix_sdk::ruma::push::{Action, RuleKind};
use matrix_sdk::ruma::{OwnedEventId, OwnedRoomId};
use sable_macros::rpc;
use serde::Serialize;

use super::{Handler, Json};
use crate::protocol::{
    DefaultNotificationModesView, EventNotificationView, EventNotificationsView,
    KeywordNotificationView, MentionNotificationModeView, MentionNotificationsView,
    MentionRuleView, NotificationModeView, NotificationSettingsView, PushFetchView, RpcCode,
    RpcError,
};
use crate::{Core, ResultExt, SignedIn, notifications, push_rules};

pub use crate::inbox::InboxFilter;
pub use crate::inbox_view::{SubscribeInboxOk, SubscribeInboxParams};

domain! {
    settings,
    default_modes,
    mention_notifications,
    event_notifications,
    master_mute,
    push_event,
    keywords,
    add_keyword,
    remove_keyword,
    set_keyword_mode,
    set_room_notification_mode,
    set_default_mode,
    set_mention_notifications,
    set_event_notification,
    set_master_mute,
    subscribe_inbox,
    backfill_inbox,
    set_options,
    push_rules,
    set_push_rule_enabled,
    set_push_rule_actions,
    add_push_rule,
    delete_push_rule,
}

#[rpc]
async fn settings(
    session: &SignedIn,
    room_id: OwnedRoomId,
) -> Result<NotificationSettingsView, RpcError> {
    let room = session.room(&room_id)?;
    let rules = session.push_rules().await?.snapshot();

    Ok(push_rules::room_settings(
        &rules,
        &room_id,
        notifications::uses_direct_push_rules(&rules, &room),
    ))
}

#[rpc]
async fn default_modes(session: &SignedIn) -> Result<DefaultNotificationModesView, RpcError> {
    Ok(push_rules::default_modes(
        &session.push_rules().await?.snapshot(),
    ))
}

#[rpc]
async fn mention_notifications(session: &SignedIn) -> Result<MentionNotificationsView, RpcError> {
    Ok(push_rules::mention_notifications(
        &session.push_rules().await?.snapshot(),
    ))
}

#[rpc]
async fn event_notifications(session: &SignedIn) -> Result<EventNotificationsView, RpcError> {
    Ok(push_rules::event_notifications(
        &session.push_rules().await?.snapshot(),
    ))
}

#[rpc]
async fn master_mute(session: &SignedIn) -> Result<Option<bool>, RpcError> {
    Ok(push_rules::master_muted(
        &session.push_rules().await?.snapshot(),
    ))
}

#[rpc]
async fn push_event(
    session: &SignedIn,
    room_id: OwnedRoomId,
    event_id: OwnedEventId,
) -> Result<PushFetchView, RpcError> {
    let client = session.client();
    let sync_service = session.sync_service();

    Ok(Box::pin(notifications::fetch_push_event(
        client,
        sync_service,
        &room_id,
        &event_id,
    ))
    .await)
}

#[rpc]
async fn keywords(session: &SignedIn) -> Result<Vec<KeywordNotificationView>, RpcError> {
    Ok(push_rules::keywords(
        &session.push_rules().await?.snapshot(),
    ))
}

#[rpc]
async fn add_keyword(session: &SignedIn, keyword: String) -> Result<(), RpcError> {
    let rules = session.push_rules().await?;
    let writes = push_rules::plan_add_keyword(&rules.snapshot(), &keyword)
        .or_report(session.core(), "add_notification_keyword")?;
    rules
        .apply(writes)
        .await
        .or_report(session.core(), "add_notification_keyword")?;

    Ok(())
}

#[rpc]
async fn remove_keyword(session: &SignedIn, keyword: String) -> Result<(), RpcError> {
    let rules = session.push_rules().await?;
    rules
        .apply(push_rules::plan_remove_keyword(&rules.snapshot(), &keyword))
        .await
        .or_report(session.core(), "remove_notification_keyword")?;

    Ok(())
}

#[rpc]
async fn set_keyword_mode(
    session: &SignedIn,
    keyword: String,
    mode: MentionNotificationModeView,
) -> Result<(), RpcError> {
    let rules = session.push_rules().await?;
    rules
        .apply(push_rules::plan_keyword_mode(
            &rules.snapshot(),
            &keyword,
            mode,
        ))
        .await
        .or_report(session.core(), "set_notification_keyword_mode")?;

    Ok(())
}

#[rpc]
async fn set_room_notification_mode(
    session: &SignedIn,
    room_id: OwnedRoomId,
    /// `null` drops the room's own rules so it follows the default again.
    #[serde(default)]
    mode: Option<NotificationModeView>,
) -> Result<(), RpcError> {
    session.room(&room_id)?;
    session.set_room_modes(vec![(room_id, mode)]).await
}

#[rpc]
async fn set_default_mode(
    session: &SignedIn,
    direct: bool,
    mode: NotificationModeView,
) -> Result<(), RpcError> {
    let rules = session.push_rules().await?;
    let before = rules.snapshot();
    let writes = push_rules::plan_default_mode(&before, direct, mode)
        .or_report(session.core(), "set_default_notification_mode")?;
    rules
        .apply(writes)
        .await
        .or_report(session.core(), "set_default_notification_mode")?;

    Ok(())
}

#[rpc]
async fn set_mention_notifications(
    session: &SignedIn,
    rule: MentionRuleView,
    mode: MentionNotificationModeView,
) -> Result<(), RpcError> {
    let rules = session.push_rules().await?;
    let writes = push_rules::plan_mention(&rules.snapshot(), rule, mode)
        .or_report(session.core(), "set_mention_notifications")?;
    rules
        .apply(writes)
        .await
        .or_report(session.core(), "set_mention_notifications")?;

    Ok(())
}

#[rpc]
async fn set_event_notification(
    session: &SignedIn,
    event: EventNotificationView,
    enabled: bool,
) -> Result<(), RpcError> {
    let client = session.client();
    let user_id = client.user_id().ok_or(RpcCode::NotLoggedIn)?;
    let rules = session.push_rules().await?;
    let writes = push_rules::plan_event(&rules.snapshot(), event, enabled, user_id)
        .or_report(session.core(), "set_event_notification")?;
    rules
        .apply(writes)
        .await
        .or_report(session.core(), "set_event_notification")?;

    Ok(())
}

#[rpc]
async fn set_master_mute(session: &SignedIn, muted: bool) -> Result<(), RpcError> {
    session
        .push_rules()
        .await?
        .apply(push_rules::plan_master(muted))
        .await
        .or_report(session.core(), "set_master_mute")?;

    Ok(())
}

#[rpc]
async fn subscribe_inbox(
    session: &SignedIn,
    params: SubscribeInboxParams,
) -> Result<SubscribeInboxOk, RpcError> {
    session.subscribe_inbox(params).await
}

#[derive(Debug, Serialize)]
#[sable_macros::wire(inline)]
pub struct BackfillInboxOk {
    pub recorded: u32,
    pub has_more: bool,
}

#[rpc(ends_with_session)]
async fn backfill_inbox(
    session: &SignedIn,
    include_read: bool,
    #[serde(default)] room_id: Option<OwnedRoomId>,
) -> Result<BackfillInboxOk, RpcError> {
    let (recorded, has_more) = session
        .backfill_inbox(include_read, room_id.as_deref())
        .await?;
    Ok(BackfillInboxOk { recorded, has_more })
}

#[sable_macros::wire(params)]
#[expect(
    clippy::struct_excessive_bools,
    reason = "wire type mirroring the notification preferences"
)]
pub struct SetOptionsParams {
    pub enabled: bool,
    pub names: bool,
    pub content: bool,
    pub encrypted_content: bool,
    pub sounds: bool,
    pub notify_once: bool,
    pub in_app_banners: bool,
}

impl Handler for SetOptionsParams {
    type Ok = ();

    fn run(self, core: &Arc<Core>) -> impl Future<Output = Result<(), RpcError>> {
        core.settings
            .notifications_enabled
            .store(self.enabled, Ordering::Relaxed);
        core.settings
            .notification_names
            .store(self.names, Ordering::Relaxed);
        core.settings
            .notification_content
            .store(self.content, Ordering::Relaxed);
        core.settings
            .notification_encrypted_content
            .store(self.encrypted_content, Ordering::Relaxed);
        core.settings
            .notification_sounds
            .store(self.sounds, Ordering::Relaxed);
        core.settings
            .notify_once
            .store(self.notify_once, Ordering::Relaxed);
        core.settings
            .in_app_banners
            .store(self.in_app_banners, Ordering::Relaxed);

        std::future::ready(Ok(()))
    }
}

#[rpc]
async fn push_rules(session: &SignedIn) -> Result<Json, RpcError> {
    let rules = session.push_rules().await?.snapshot();
    serde_json::to_value(rules)
        .map(Json)
        .or_failed(session.core(), "push_rules")
}

#[rpc]
async fn set_push_rule_enabled(
    session: &SignedIn,
    #[cfg_attr(feature = "typegen", specta(type = String))] kind: RuleKind,
    rule_id: String,
    enabled: bool,
) -> Result<(), RpcError> {
    session
        .push_rules()
        .await?
        .apply(vec![push_rules::RuleWrite::Enabled {
            kind,
            rule_id,
            enabled,
        }])
        .await
        .or_report(session.core(), "set_push_rule_enabled")
}

#[rpc]
async fn set_push_rule_actions(
    session: &SignedIn,
    #[cfg_attr(feature = "typegen", specta(type = String))] kind: RuleKind,
    rule_id: String,
    #[cfg_attr(feature = "typegen", specta(type = Vec<specta_typescript::Unknown>))] actions: Vec<
        Action,
    >,
) -> Result<(), RpcError> {
    session
        .push_rules()
        .await?
        .apply(vec![push_rules::RuleWrite::Actions {
            kind,
            rule_id,
            actions,
        }])
        .await
        .or_report(session.core(), "set_push_rule_actions")
}

#[rpc]
async fn add_push_rule(
    session: &SignedIn,
    #[cfg_attr(feature = "typegen", specta(type = String))] kind: RuleKind,
    rule: serde_json::Value,
) -> Result<(), RpcError> {
    let rule = push_rules::new_rule(&kind, rule).or_failed(session.core(), "add_push_rule")?;
    session
        .push_rules()
        .await?
        .apply(vec![push_rules::RuleWrite::Put(rule)])
        .await
        .or_report(session.core(), "add_push_rule")
}

#[rpc]
async fn delete_push_rule(
    session: &SignedIn,
    #[cfg_attr(feature = "typegen", specta(type = String))] kind: RuleKind,
    rule_id: String,
) -> Result<(), RpcError> {
    session
        .push_rules()
        .await?
        .apply(vec![push_rules::RuleWrite::Delete { kind, rule_id }])
        .await
        .or_report(session.core(), "delete_push_rule")
}
