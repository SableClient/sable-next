use sable_model::text::visible_name;

use matrix_sdk::ruma::OwnedUserId;
use serde::Deserialize;
use serde_json::{Map, Value};
use serde_with::DefaultOnError;

use crate::Core;
use crate::SignedIn;
use crate::cosmetics::MEMBER_COLOR_FIELD;
use crate::lenient::object;
use crate::nicknames::Nicknames;
use crate::protocol::{
    CoreEvent, FieldEdit, OverrideColorView, OverrideTextView, ProfileOverrideView,
    ProfileOverridesView, RpcCode, RpcError, SealStateView, SealedAccountDataView,
};
use crate::view::encrypted_source;

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[sable_macros::wire]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum AvatarEditView {
    Keep,
    Clear,
    Url {
        url: String,
    },
    /// Encrypted in the webview with the account data key in hand.
    Encrypted {
        file: Value,
    },
}

#[sable_macros::wire(params)]
pub struct SetProfileOverrideParams {
    pub user_id: OwnedUserId,
    pub display_name: FieldEdit,
    pub avatar: AvatarEditView,
    pub color: FieldEdit,
}

pub(crate) const PROFILE_OVERRIDES_EVENT: &str = "m.profile_overrides";
const UNSTABLE_PROFILE_OVERRIDES_EVENT: &str = "org.matrix.msc4529.profile_overrides";

pub(crate) fn is_override_event(event_type: &str) -> bool {
    event_type == PROFILE_OVERRIDES_EVENT || event_type == UNSTABLE_PROFILE_OVERRIDES_EVENT
}

/// An explicit `null` clears the field; a missing or wrong-typed one is unset.
#[derive(Default, Deserialize)]
#[serde(untagged)]
enum Stored<T> {
    Cleared(()),
    Set(T),
    #[default]
    #[serde(skip)]
    Unset,
}

#[serde_with::apply(_ => #[serde_as(deserialize_as = "DefaultOnError")] #[serde(default)])]
#[serde_with::serde_as]
#[derive(Deserialize)]
struct OverrideEntryIn {
    #[serde(rename = "displayname")]
    display_name: Stored<String>,
    #[serde(rename = "avatar_url")]
    avatar: Stored<Value>,
    #[serde(rename = "eu.she-a.color")]
    color: Stored<ColorIn>,
}

#[serde_with::apply(_ => #[serde_as(deserialize_as = "DefaultOnError")] #[serde(default)])]
#[serde_with::serde_as]
#[derive(Default, Deserialize)]
struct ColorIn {
    on_light: Option<String>,
    on_dark: Option<String>,
}

fn text_override(value: Stored<String>) -> OverrideTextView {
    match value {
        Stored::Set(value) if visible_name(&value).is_some() => OverrideTextView::Set { value },
        Stored::Cleared(()) | Stored::Set(_) => OverrideTextView::Cleared,
        Stored::Unset => OverrideTextView::Unset,
    }
}

fn avatar_override(value: Stored<Value>) -> OverrideTextView {
    match value {
        Stored::Set(Value::String(value)) => OverrideTextView::Set { value },
        Stored::Set(file) => encrypted_source(Some(file))
            .map_or(OverrideTextView::Unset, |value| OverrideTextView::Set {
                value,
            }),
        Stored::Cleared(()) => OverrideTextView::Cleared,
        Stored::Unset => OverrideTextView::Unset,
    }
}

fn color_override(value: Stored<ColorIn>) -> OverrideColorView {
    match value {
        Stored::Cleared(()) => OverrideColorView::Cleared,
        Stored::Set(ColorIn {
            on_light: None,
            on_dark: None,
        })
        | Stored::Unset => OverrideColorView::Unset,
        Stored::Set(ColorIn { on_light, on_dark }) => OverrideColorView::Set {
            light: on_light,
            dark: on_dark,
        },
    }
}

pub(crate) fn overrides(content: Option<&Value>) -> Vec<ProfileOverrideView> {
    content
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
        .filter_map(|(user_id, entry)| {
            let user_id = OwnedUserId::try_from(user_id.as_str()).ok()?;
            let entry = OverrideEntryIn::deserialize(entry).ok()?;
            Some(ProfileOverrideView {
                user_id,
                display_name: text_override(entry.display_name),
                avatar: avatar_override(entry.avatar),
                color: color_override(entry.color),
            })
        })
        .collect()
}

#[cfg(not(target_family = "wasm"))]
pub(crate) async fn notification_name(client: &matrix_sdk::Client, sender: &str) -> Option<String> {
    let stored = local_overrides(client).await.ok()?;
    let entry = overrides(stored.content.as_ref())
        .into_iter()
        .find(|entry| entry.user_id == sender)?;
    match entry.display_name {
        OverrideTextView::Set { value } => Some(value),
        OverrideTextView::Cleared => Some(sender.to_owned()),
        OverrideTextView::Unset => None,
    }
}

/// The avatar a nickname gives `sender`: `Some(None)` when it hides theirs. An encrypted
/// picture is left to the real one, since nothing bounds its download in a push process.
#[cfg(not(target_family = "wasm"))]
pub(crate) async fn notification_avatar(
    client: &matrix_sdk::Client,
    sender: &str,
) -> Option<Option<String>> {
    let stored = local_overrides(client).await.ok()?;
    let entry = overrides(stored.content.as_ref())
        .into_iter()
        .find(|entry| entry.user_id == sender)?;
    match entry.avatar {
        OverrideTextView::Set { value } => crate::media::mxc_only(&value).map(Some),
        OverrideTextView::Cleared => Some(None),
        OverrideTextView::Unset => None,
    }
}

fn apply_text(entry: &mut Map<String, Value>, key: &str, edit: &FieldEdit) {
    match edit {
        FieldEdit::Keep => {}
        FieldEdit::Set { value } if !value.is_empty() => {
            entry.insert(key.to_owned(), Value::from(value.as_str()));
        }
        FieldEdit::Clear | FieldEdit::Set { .. } => {
            entry.remove(key);
        }
    }
}

/// Fields we do not model survive; a user left with nothing is dropped.
pub(crate) fn edited_overrides(stored: Option<Value>, edit: &SetProfileOverrideParams) -> Value {
    let user_id = edit.user_id.as_str();
    let mut content = object(stored);
    let mut entry = object(content.remove(user_id));
    apply_text(&mut entry, "displayname", &edit.display_name);
    match &edit.avatar {
        AvatarEditView::Keep => {}
        AvatarEditView::Clear => {
            entry.remove("avatar_url");
        }
        AvatarEditView::Url { url } => {
            entry.insert("avatar_url".to_owned(), Value::from(url.as_str()));
        }
        AvatarEditView::Encrypted { file } => {
            entry.insert("avatar_url".to_owned(), file.clone());
        }
    }
    match &edit.color {
        FieldEdit::Keep => {}
        FieldEdit::Set { value } if !value.is_empty() => {
            entry.insert(
                MEMBER_COLOR_FIELD.to_owned(),
                serde_json::json!({ "on_light": value, "on_dark": value }),
            );
        }
        FieldEdit::Clear | FieldEdit::Set { .. } => {
            entry.remove(MEMBER_COLOR_FIELD);
        }
    }
    if !entry.is_empty() {
        content.insert(user_id.to_owned(), Value::Object(entry));
    }
    Value::Object(content)
}

struct StoredOverrides {
    content: Option<Value>,
    event_type: &'static str,
    protection: SealStateView,
    can_seal: bool,
}

impl StoredOverrides {
    fn new(event_type: &'static str, document: SealedAccountDataView) -> Self {
        Self {
            content: document.content,
            event_type,
            protection: document.state,
            can_seal: document.can_seal,
        }
    }
}

/// MSC4529's stable type wins, unless it is plain while the unstable type is sealed.
async fn stored_overrides(
    stable: impl Future<Output = matrix_sdk::Result<SealedAccountDataView>>,
    unstable: impl Future<Output = matrix_sdk::Result<SealedAccountDataView>>,
) -> matrix_sdk::Result<StoredOverrides> {
    let stable = stable.await?;
    if stable.state != SealStateView::Plain {
        return Ok(StoredOverrides::new(PROFILE_OVERRIDES_EVENT, stable));
    }
    let unstable = unstable.await?;
    if stable.content.is_some() && unstable.state == SealStateView::Plain {
        return Ok(StoredOverrides {
            can_seal: false,
            ..StoredOverrides::new(PROFILE_OVERRIDES_EVENT, stable)
        });
    }
    Ok(StoredOverrides::new(
        UNSTABLE_PROFILE_OVERRIDES_EVENT,
        unstable,
    ))
}

#[cfg(not(target_family = "wasm"))]
async fn local_overrides(client: &matrix_sdk::Client) -> matrix_sdk::Result<StoredOverrides> {
    use crate::sealed_account_data::read_sealed;
    stored_overrides(
        read_sealed(client, PROFILE_OVERRIDES_EVENT, false),
        read_sealed(client, UNSTABLE_PROFILE_OVERRIDES_EVENT, false),
    )
    .await
}

pub(crate) fn feeds_nicknames(event_type: &str) -> bool {
    is_override_event(event_type) || event_type == crate::sealed_account_data::ADK_SECRET
}

impl SignedIn {
    pub(crate) fn watch_nicknames(&self) {
        let core = self.clone();
        self.track_session_task(async move {
            loop {
                core.reload_nicknames().await;
                core.core().nicknames_stale.notified().await;
            }
        });
    }

    pub(crate) async fn reload_nicknames(&self) {
        let Ok(view) = self.profile_overrides_view().await else {
            return;
        };
        let own_user_id = self.client().user_id().map(ToOwned::to_owned);
        let next = Nicknames::from_overrides(view.overrides, own_user_id.as_deref());
        let changed = self.core().nicknames.borrow().changed(&next);
        if changed.is_empty() {
            return;
        }
        self.core().nicknames.send_replace(next.clone());
        self.overlay_timeline_nicknames(&next, &changed);
        self.core()
            .emit(CoreEvent::NicknamesChanged { user_ids: changed });
    }
}

impl SignedIn {
    async fn stored_overrides(&self) -> Result<StoredOverrides, RpcError> {
        use crate::ResultExt;
        stored_overrides(
            self.fetch_document(PROFILE_OVERRIDES_EVENT),
            self.fetch_document(UNSTABLE_PROFILE_OVERRIDES_EVENT),
        )
        .await
        .or_failed(self.core(), "profile_overrides")
    }

    pub(crate) async fn profile_overrides_view(&self) -> Result<ProfileOverridesView, RpcError> {
        Ok(Core::overrides_view(&self.stored_overrides().await?))
    }

    /// A plaintext unstable document read while the key is at hand is sealed.
    pub(crate) async fn profile_overrides(&self) -> Result<ProfileOverridesView, RpcError> {
        let _guard = self.state().account_data_writes.lock().await;
        let stored = self.stored_overrides().await?;
        let view = Core::overrides_view(&stored);
        if stored.event_type == UNSTABLE_PROFILE_OVERRIDES_EVENT
            && stored.protection == SealStateView::Plain
            && stored.can_seal
            && !view.overrides.is_empty()
            && let Some(content) = &stored.content
        {
            self.set_sealed_account_data_locked(UNSTABLE_PROFILE_OVERRIDES_EVENT, content)
                .await?;
        }
        Ok(view)
    }

    /// Refused while locked: writing from an empty view would erase the other
    /// devices' copy.
    pub(crate) async fn set_profile_override(
        &self,
        edit: &SetProfileOverrideParams,
    ) -> Result<ProfileOverridesView, RpcError> {
        let _guard = self.state().account_data_writes.lock().await;
        let stored = self.stored_overrides().await?;
        if stored.protection == SealStateView::Locked {
            return Err(RpcCode::DocumentLocked.into());
        }
        let content = edited_overrides(stored.content, edit);
        if stored.event_type == PROFILE_OVERRIDES_EVENT && stored.protection == SealStateView::Plain
        {
            self.set_account_data(PROFILE_OVERRIDES_EVENT, &content)
                .await?;
        } else {
            self.set_sealed_account_data_locked(stored.event_type, &content)
                .await?;
        }
        self.core().emit(CoreEvent::AccountDataChanged {
            event_type: stored.event_type.to_owned(),
        });
        Ok(Core::overrides_view(&StoredOverrides {
            content: Some(content),
            ..stored
        }))
    }
}

impl Core {
    fn overrides_view(stored: &StoredOverrides) -> ProfileOverridesView {
        ProfileOverridesView {
            overrides: if stored.protection == SealStateView::Locked {
                Vec::new()
            } else {
                overrides(stored.content.as_ref())
            },
            protection: stored.protection,
            can_seal: stored.can_seal,
        }
    }
}

#[cfg(test)]
mod tests {
    use matrix_sdk::ruma::events::room::MediaSource;
    use matrix_sdk::ruma::owned_user_id;
    use serde_json::json;

    use super::{AvatarEditView, SetProfileOverrideParams, edited_overrides, overrides};
    use crate::protocol::{FieldEdit, OverrideColorView, OverrideTextView};

    fn keep() -> SetProfileOverrideParams {
        SetProfileOverrideParams {
            user_id: owned_user_id!("@a:example.org"),
            display_name: FieldEdit::Keep,
            avatar: AvatarEditView::Keep,
            color: FieldEdit::Keep,
        }
    }

    #[test]
    fn a_wrong_typed_field_reads_as_unset() {
        let read = overrides(Some(&json!({
            "@a:example.org": {
                "displayname": 3, "avatar_url": 4, "eu.she-a.color": "red"
            },
            "@b:example.org": { "eu.she-a.color": { "on_light": 1 } },
        })));

        assert_eq!(read.len(), 2);
        for entry in &read {
            assert_eq!(entry.display_name, OverrideTextView::Unset);
            assert_eq!(entry.avatar, OverrideTextView::Unset);
            assert_eq!(entry.color, OverrideColorView::Unset);
        }
    }

    #[test]
    fn an_edit_writes_the_color_as_both_themes() {
        let edit = SetProfileOverrideParams {
            color: FieldEdit::Set {
                value: "#abcdef".to_owned(),
            },
            ..keep()
        };
        assert_eq!(
            edited_overrides(None, &edit),
            json!({ "@a:example.org": {
                "eu.she-a.color": { "on_light": "#abcdef", "on_dark": "#abcdef" }
            }})
        );
    }

    #[test]
    fn each_field_tells_unset_from_cleared_from_set() {
        let content = json!({
            "@a:example.org": {
                "displayname": null,
                "avatar_url": "mxc://example.org/a",
                "eu.she-a.color": { "on_dark": "#112233" },
            },
            "@b:example.org": { "displayname": "Bee", "eu.she-a.color": null },
            "not a user": { "displayname": "x" },
            "@c:example.org": "not an object",
        });
        let read = overrides(Some(&content));

        assert_eq!(read.len(), 2);
        let first = read.first().expect("first override");
        assert_eq!(first.user_id.as_str(), "@a:example.org");
        assert_eq!(first.display_name, OverrideTextView::Cleared);
        assert_eq!(
            first.avatar,
            OverrideTextView::Set {
                value: "mxc://example.org/a".to_owned()
            }
        );
        assert_eq!(
            first.color,
            OverrideColorView::Set {
                light: None,
                dark: Some("#112233".to_owned())
            }
        );
        let second = read.get(1).expect("second override");
        assert_eq!(second.avatar, OverrideTextView::Unset);
        assert_eq!(second.color, OverrideColorView::Cleared);
    }

    #[test]
    fn an_encrypted_avatar_is_handed_on_as_a_decryptable_source() {
        let file = json!({
            "url": "mxc://example.org/enc",
            "v": "v2",
            "iv": "AAAAAAAAAAAAAAAAAAAAAA",
            "hashes": { "sha256": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
            "key": {
                "kty": "oct",
                "key_ops": ["encrypt", "decrypt"],
                "alg": "A256CTR",
                "k": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
                "ext": true,
            },
        });
        let read = overrides(Some(&json!({ "@a:example.org": { "avatar_url": file } })));

        let OverrideTextView::Set { value } = &read.first().expect("override").avatar else {
            panic!("expected an avatar");
        };
        assert!(matches!(
            serde_json::from_str::<MediaSource>(value),
            Ok(MediaSource::Encrypted(_))
        ));
    }

    #[test]
    fn an_avatar_missing_part_of_its_file_is_not_encrypted() {
        let partial = json!({ "url": "mxc://example.org/enc", "v": "v2", "iv": "iv" });
        let read = overrides(Some(
            &json!({ "@a:example.org": { "avatar_url": partial } }),
        ));

        assert_eq!(
            read.first().expect("override").avatar,
            OverrideTextView::Unset
        );
    }

    #[test]
    fn an_edit_keeps_unknown_fields_and_drops_an_emptied_user() {
        let stored = json!({
            "@a:example.org": { "displayname": "A", "x.extra": 1 },
            "@b:example.org": { "displayname": "B" },
        });
        let edit = SetProfileOverrideParams {
            display_name: FieldEdit::Set {
                value: "Ay".to_owned(),
            },
            color: FieldEdit::Set {
                value: "#abcdef".to_owned(),
            },
            ..keep()
        };
        let next = edited_overrides(Some(stored), &edit);
        assert_eq!(
            next["@a:example.org"],
            json!({
                "displayname": "Ay",
                "x.extra": 1,
                "eu.she-a.color": { "on_light": "#abcdef", "on_dark": "#abcdef" },
            })
        );

        let reset = SetProfileOverrideParams {
            user_id: owned_user_id!("@b:example.org"),
            display_name: FieldEdit::Clear,
            avatar: AvatarEditView::Clear,
            color: FieldEdit::Clear,
        };
        assert_eq!(
            edited_overrides(Some(next), &reset).get("@b:example.org"),
            None
        );
    }
}
