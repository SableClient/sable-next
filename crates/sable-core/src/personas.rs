use crate::api::personas::ReorderParams;
use crate::api::personas::SaveParams;
use crate::api::personas::SetSelectionParams;
use crate::api::personas::{AccountRoomParams, DisableRoomParams};
use std::collections::{BTreeMap, BTreeSet};

use matrix_sdk::Room;
use matrix_sdk::ruma::TransactionId;
use matrix_sdk::ruma::events::room::message::RoomMessageEventContentWithoutRelation;
use matrix_sdk::ruma::events::{
    AnyMessageLikeEventContent, GlobalAccountDataEventType, MessageLikeEventContent,
};
use matrix_sdk::ruma::serde::Raw;
use matrix_sdk::send_queue::LocalEchoContent;
use sable_model::non_blank::{NonBlank, NonBlankVerbatim};
use serde::{Deserialize, Serialize, Serializer};
use serde_json::{Map, Value, json};
use serde_with::{DefaultOnError, MapSkipError, VecSkipError, serde_as};

use crate::Core;
use crate::ResultExt;
use crate::SignedIn;
use crate::profiles::pronoun_sets;
use crate::protocol::PersonaAlternateAvatarView;
use crate::protocol::{
    PerMessageProfileView, PersonaCatalogView, PersonaSelectionView, PersonaSortFlagsView,
    PersonaTriggerView, PersonaView, PluralkitImportView, PronounView, RpcCode, RpcError,
};

pub(crate) const CATALOG_V3: &str = "fi.mau.msc4461.per_message_profiles.v3";
const CATALOG_V2: &str = "fi.mau.msc4461.per_message_profiles.v2";
const SELECTION_PREFIX: &str = "fyi.cisnt.permessageprofile";

pub(crate) const PER_MESSAGE_PROFILE: &str = "com.beeper.per_message_profile";

pub(crate) fn is_persona_event(event_type: &str) -> bool {
    event_type == CATALOG_V3
        || event_type == CATALOG_V2
        || event_type
            .strip_prefix(SELECTION_PREFIX)
            .is_some_and(|scope| scope.starts_with('.'))
}

fn selection_type(scope: &str) -> String {
    format!("{SELECTION_PREFIX}.{scope}")
}

fn selection_event(scope: &str) -> GlobalAccountDataEventType {
    GlobalAccountDataEventType::from(selection_type(scope))
}

#[serde_as]
#[derive(Deserialize)]
struct TriggerIn {
    #[serde_as(as = "NonBlankVerbatim")]
    #[serde(default)]
    prefix: Option<String>,
    #[serde_as(as = "NonBlankVerbatim")]
    #[serde(default)]
    suffix: Option<String>,
    #[serde_as(deserialize_as = "DefaultOnError")]
    #[serde(default)]
    keep_trigger: Option<bool>,
    #[serde_as(as = "NonBlankVerbatim")]
    #[serde(default, rename = "net.f0rest.alternate_avatar_id")]
    alternate_avatar_id: Option<String>,
}

impl TriggerIn {
    fn into_view(self) -> Option<PersonaTriggerView> {
        if self.prefix.is_none() && self.suffix.is_none() {
            return None;
        }

        Some(PersonaTriggerView {
            prefix: self.prefix,
            suffix: self.suffix,
            keep_trigger: self.keep_trigger.unwrap_or(false),
            alternate_avatar_id: self.alternate_avatar_id,
        })
    }
}

#[serde_as]
#[derive(Deserialize)]
struct TriggerV2In {
    #[serde_as(deserialize_as = "DefaultOnError<Vec<NonBlankVerbatim>>")]
    #[serde(default)]
    prefix: Vec<Option<String>>,
    #[serde_as(deserialize_as = "DefaultOnError<Vec<NonBlankVerbatim>>")]
    #[serde(default, rename = "net.f0rest.suffix")]
    suffix: Vec<Option<String>>,
    #[serde_as(deserialize_as = "DefaultOnError<VecSkipError<_>>")]
    #[serde(default, rename = "net.f0rest.circumfix")]
    circumfix: Vec<TriggerIn>,
}

impl TriggerV2In {
    fn into_views(self) -> Vec<PersonaTriggerView> {
        let circumfixes = self
            .circumfix
            .into_iter()
            .filter(|trigger| trigger.prefix.is_some() && trigger.suffix.is_some())
            .map(|trigger| PersonaTriggerView {
                prefix: trigger.prefix,
                suffix: trigger.suffix,
                keep_trigger: false,
                alternate_avatar_id: None,
            });
        let prefixes = self
            .prefix
            .into_iter()
            .flatten()
            .map(|prefix| PersonaTriggerView {
                prefix: Some(prefix),
                suffix: None,
                keep_trigger: false,
                alternate_avatar_id: None,
            });
        let suffixes = self
            .suffix
            .into_iter()
            .flatten()
            .map(|suffix| PersonaTriggerView {
                prefix: None,
                suffix: Some(suffix),
                keep_trigger: false,
                alternate_avatar_id: None,
            });

        circumfixes.chain(prefixes).chain(suffixes).collect()
    }
}

#[serde_as]
#[derive(Default, Deserialize)]
struct ColorsIn {
    #[serde_as(as = "NonBlank")]
    #[serde(default)]
    on_light: Option<String>,
    #[serde_as(as = "NonBlank")]
    #[serde(default)]
    on_dark: Option<String>,
}

#[serde_as]
#[derive(Deserialize)]
struct PluralkitIn {
    #[serde_as(as = "NonBlank")]
    #[serde(default)]
    id: Option<String>,
    #[serde_as(as = "NonBlank")]
    #[serde(default)]
    uuid: Option<String>,
    #[serde_as(as = "NonBlank")]
    #[serde(default)]
    avatar_url: Option<String>,
    #[serde_as(as = "NonBlank")]
    #[serde(default)]
    description: Option<String>,
}

impl PluralkitIn {
    fn into_view(self) -> Option<PluralkitImportView> {
        Some(PluralkitImportView {
            id: self.id?,
            uuid: self.uuid,
            avatar_url: self.avatar_url,
            description: self.description,
        })
    }
}

#[serde_as]
#[derive(Deserialize)]
struct AlternateAvatarIn {
    #[serde_as(as = "NonBlank")]
    #[serde(default)]
    id: Option<String>,
    #[serde_as(as = "NonBlank")]
    #[serde(default)]
    avatar_url: Option<String>,
}

impl AlternateAvatarIn {
    fn into_view(self) -> Option<PersonaAlternateAvatarView> {
        Some(PersonaAlternateAvatarView {
            id: self.id?,
            avatar_url: self.avatar_url?,
        })
    }
}

#[serde_as]
#[derive(Deserialize)]
struct SortFlagsIn {
    #[serde_as(deserialize_as = "DefaultOnError")]
    #[serde(default)]
    hidden: Option<bool>,
}

impl SortFlagsIn {
    fn into_view(self) -> Option<PersonaSortFlagsView> {
        Some(PersonaSortFlagsView {
            hidden: self.hidden?,
        })
    }
}

#[serde_as]
#[derive(Deserialize)]
struct PersonaIn {
    #[serde_as(as = "NonBlank")]
    #[serde(default)]
    id: Option<String>,
    #[serde_as(deserialize_as = "DefaultOnError")]
    #[serde(default)]
    displayname: Option<String>,
    #[serde_as(as = "NonBlank")]
    #[serde(default)]
    avatar_url: Option<String>,
    #[serde(default, rename = "io.fsky.nyx.pronouns")]
    pronouns: Option<Value>,
    #[serde_as(deserialize_as = "DefaultOnError")]
    #[serde(default, rename = "eu.she-a.color")]
    colors: Option<ColorsIn>,
    #[serde_as(deserialize_as = "DefaultOnError<Option<VecSkipError<_>>>")]
    #[serde(default)]
    triggers: Option<Vec<TriggerIn>>,
    #[serde_as(deserialize_as = "DefaultOnError")]
    #[serde(default)]
    trigger: Option<TriggerV2In>,
    #[serde_as(deserialize_as = "DefaultOnError")]
    #[serde(default, rename = "net.f0rest.pkimport")]
    pluralkit: Option<PluralkitIn>,
    #[serde_as(deserialize_as = "DefaultOnError")]
    #[serde(default, rename = "net.f0rest.last_used")]
    last_used: Option<u64>,
    #[serde(default, rename = "net.f0rest.alternate_avatars")]
    alternate_avatars: Option<Vec<AlternateAvatarIn>>,
    #[serde_as(deserialize_as = "DefaultOnError")]
    #[serde(default, rename = "net.f0rest.biography")]
    biography: Option<String>,
    #[serde_as(deserialize_as = "DefaultOnError")]
    #[serde(default, rename = "net.f0rest.banner_url")]
    banner_url: Option<String>,
    #[serde_as(deserialize_as = "DefaultOnError")]
    #[serde(default, rename = "net.f0rest.is_animal")]
    pub is_animal: Option<String>,
    #[serde_as(deserialize_as = "DefaultOnError")]
    #[serde(default, rename = "net.f0rest.has_animal")]
    pub has_animal: Option<String>,
    #[serde_as(deserialize_as = "DefaultOnError")]
    #[serde(default, rename = "net.f0rest.animal_need")]
    pub animal_need: Option<String>,
    #[serde_as(deserialize_as = "DefaultOnError")]
    #[serde(default, rename = "net.f0rest.sort_flags")]
    pub sort_flags: Option<SortFlagsIn>,
}

impl PersonaIn {
    fn into_view(self) -> Option<PersonaView> {
        let colors = self.colors.unwrap_or_default();
        let triggers = match self.triggers {
            Some(entries) => entries
                .into_iter()
                .filter_map(TriggerIn::into_view)
                .collect(),
            None => self.trigger.map_or_else(Vec::new, TriggerV2In::into_views),
        };

        let alternate_avatars = self.alternate_avatars.map(|entries| {
            entries
                .into_iter()
                .filter_map(AlternateAvatarIn::into_view)
                .collect()
        });

        Some(PersonaView {
            id: self.id?,
            display_name: self.displayname?,
            avatar_url: self.avatar_url,
            pronouns: pronoun_sets(self.pronouns.as_ref()),
            color_on_light: colors.on_light,
            color_on_dark: colors.on_dark,
            triggers,
            pluralkit: self.pluralkit.and_then(PluralkitIn::into_view),
            last_used: self.last_used,
            alternate_avatars,
            biography: self.biography,
            banner_url: self.banner_url,
            is_animal: self.is_animal,
            has_animal: self.has_animal,
            animal_need: self.animal_need,
            sort_flags: self.sort_flags.and_then(SortFlagsIn::into_view),
        })
    }
}

#[serde_as]
#[derive(Deserialize)]
struct ProfilesIn {
    #[serde_as(deserialize_as = "DefaultOnError<Option<VecSkipError<_>>>")]
    #[serde(default)]
    profiles: Option<Vec<PersonaIn>>,
}

fn personas_from_catalog(content: &Value) -> Vec<PersonaView> {
    #[serde_as]
    #[derive(Deserialize)]
    struct Wrapped {
        #[serde_as(deserialize_as = "DefaultOnError")]
        #[serde(default)]
        content: Option<ProfilesIn>,
    }

    let profiles = ProfilesIn::deserialize(content)
        .ok()
        .and_then(|catalog| catalog.profiles)
        .or_else(|| Wrapped::deserialize(content).ok()?.content?.profiles);

    let personas: Vec<_> = profiles
        .into_iter()
        .flatten()
        .filter_map(PersonaIn::into_view)
        .collect();
    let mut taken: BTreeSet<_> = personas.iter().map(|persona| persona.id.clone()).collect();
    let mut seen = BTreeSet::new();
    personas
        .into_iter()
        .map(|mut persona| {
            if !seen.insert(persona.id.clone()) {
                let mut n = 2;
                while taken.contains(&format!("{}-{n}", persona.id)) {
                    n += 1;
                }
                persona.id = format!("{}-{n}", persona.id);
                taken.insert(persona.id.clone());
            }
            persona
        })
        .collect()
}

#[derive(Serialize)]
struct PronounOut {
    summary: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    language: Option<String>,
}

impl From<&PronounView> for PronounOut {
    fn from(pronoun: &PronounView) -> Self {
        Self {
            summary: pronoun.summary.clone(),
            language: pronoun.language.clone(),
        }
    }
}

#[derive(Serialize)]
struct ColorsOut {
    #[serde(skip_serializing_if = "Option::is_none")]
    on_light: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    on_dark: Option<String>,
}

impl ColorsOut {
    fn new(on_light: Option<String>, on_dark: Option<String>) -> Option<Self> {
        (on_light.is_some() || on_dark.is_some()).then_some(Self { on_light, on_dark })
    }
}

#[derive(Serialize)]
struct LookOut {
    #[serde(rename = "io.fsky.nyx.pronouns", skip_serializing_if = "Vec::is_empty")]
    pronouns: Vec<PronounOut>,
    #[serde(rename = "eu.she-a.color", skip_serializing_if = "Option::is_none")]
    colors: Option<ColorsOut>,
    #[serde(
        rename = "net.f0rest.biography",
        skip_serializing_if = "Option::is_none"
    )]
    pub biography: Option<String>,
    #[serde(
        rename = "net.f0rest.banner_url",
        skip_serializing_if = "Option::is_none"
    )]
    pub banner_url: Option<String>,
    #[serde(
        rename = "net.f0rest.is_animal",
        skip_serializing_if = "Option::is_none"
    )]
    pub is_animal: Option<String>,
    #[serde(
        rename = "net.f0rest.has_animal",
        skip_serializing_if = "Option::is_none"
    )]
    pub has_animal: Option<String>,
    #[serde(
        rename = "net.f0rest.animal_need",
        skip_serializing_if = "Option::is_none"
    )]
    pub animal_need: Option<String>,
}

impl From<&PersonaView> for LookOut {
    fn from(persona: &PersonaView) -> Self {
        Self {
            pronouns: persona.pronouns.iter().map(Into::into).collect(),
            colors: ColorsOut::new(
                persona.color_on_light.clone(),
                persona.color_on_dark.clone(),
            ),
            biography: persona.biography.clone(),
            banner_url: persona.banner_url.clone(),
            is_animal: persona.is_animal.clone(),
            has_animal: persona.has_animal.clone(),
            animal_need: persona.animal_need.clone(),
        }
    }
}

impl From<&PerMessageProfileView> for LookOut {
    fn from(profile: &PerMessageProfileView) -> Self {
        Self {
            pronouns: profile.pronouns.iter().map(Into::into).collect(),
            colors: ColorsOut::new(
                profile.color_on_light.clone(),
                profile.color_on_dark.clone(),
            ),
            biography: profile.biography.clone(),
            banner_url: profile.banner_url.clone(),
            is_animal: profile.is_animal.clone(),
            has_animal: profile.has_animal.clone(),
            animal_need: profile.animal_need.clone(),
        }
    }
}

#[derive(Serialize)]
struct PluralkitOut {
    id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    uuid: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    avatar_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    description: Option<String>,
}

impl From<&PluralkitImportView> for PluralkitOut {
    fn from(pluralkit: &PluralkitImportView) -> Self {
        Self {
            id: pluralkit.id.clone(),
            uuid: pluralkit.uuid.clone(),
            avatar_url: pluralkit.avatar_url.clone(),
            description: pluralkit.description.clone(),
        }
    }
}

#[derive(Serialize)]
struct TriggerOut {
    #[serde(skip_serializing_if = "Option::is_none")]
    prefix: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    suffix: Option<String>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    keep_trigger: bool,
    #[serde(
        rename = "net.f0rest.alternate_avatar_id",
        skip_serializing_if = "Option::is_none"
    )]
    alternate_avatar_id: Option<String>,
}

impl From<&PersonaTriggerView> for TriggerOut {
    fn from(trigger: &PersonaTriggerView) -> Self {
        Self {
            prefix: trigger.prefix.clone(),
            suffix: trigger.suffix.clone(),
            keep_trigger: trigger.keep_trigger,
            alternate_avatar_id: trigger.alternate_avatar_id.clone(),
        }
    }
}

#[derive(Serialize)]
struct AlternateAvatarOut {
    id: String,
    avatar_url: String,
}

impl From<&PersonaAlternateAvatarView> for AlternateAvatarOut {
    fn from(avatar: &PersonaAlternateAvatarView) -> Self {
        Self {
            id: avatar.id.clone(),
            avatar_url: avatar.avatar_url.clone(),
        }
    }
}

#[derive(Serialize)]
struct SortFlagsOut {
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    hidden: bool,
}

impl From<&PersonaSortFlagsView> for SortFlagsOut {
    fn from(sort_flags: &PersonaSortFlagsView) -> Self {
        Self {
            hidden: sort_flags.hidden,
        }
    }
}

#[derive(Serialize)]
struct PersonaOut {
    id: String,
    displayname: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    avatar_url: Option<String>,
    #[serde(flatten)]
    look: LookOut,
    #[serde(
        rename = "net.f0rest.pkimport",
        skip_serializing_if = "Option::is_none"
    )]
    pluralkit: Option<PluralkitOut>,
    triggers: Vec<TriggerOut>,
    #[serde(
        rename = "net.f0rest.last_used",
        skip_serializing_if = "Option::is_none"
    )]
    last_used: Option<u64>,
    #[serde(
        rename = "net.f0rest.alternate_avatars",
        skip_serializing_if = "Option::is_none"
    )]
    alternate_avatars: Option<Vec<AlternateAvatarOut>>,
    #[serde(
        rename = "net.f0rest.sort_flags",
        skip_serializing_if = "Option::is_none"
    )]
    sort_flags: Option<SortFlagsOut>,
}

impl From<&PersonaView> for PersonaOut {
    fn from(persona: &PersonaView) -> Self {
        Self {
            id: persona.id.clone(),
            displayname: persona.display_name.clone(),
            avatar_url: persona.avatar_url.clone(),
            look: persona.into(),
            pluralkit: persona.pluralkit.as_ref().map(Into::into),
            triggers: persona.triggers.iter().map(Into::into).collect(),
            last_used: persona.last_used,
            alternate_avatars: persona
                .alternate_avatars
                .as_ref()
                .map(|vec| vec.iter().map(Into::into).collect()),
            sort_flags: persona.sort_flags.as_ref().map(Into::into),
        }
    }
}

#[derive(Serialize)]
struct CatalogOut {
    profiles: Vec<PersonaOut>,
}

#[serde_as]
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SelectionIn {
    #[serde_as(as = "NonBlank")]
    #[serde(default)]
    profile_id: Option<String>,
    #[serde_as(deserialize_as = "DefaultOnError")]
    #[serde(default)]
    valid_until: Option<u64>,
    #[serde_as(as = "NonBlank")]
    #[serde(default)]
    alternate_avatar_id: Option<String>,
}

impl SelectionIn {
    fn into_view(self) -> Option<PersonaSelectionView> {
        Some(PersonaSelectionView {
            persona_id: self.profile_id?,
            valid_until: self.valid_until,
            alternate_avatar_id: self.alternate_avatar_id,
        })
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SelectionOut {
    profile_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    valid_until: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    alternate_avatar_id: Option<String>,
}

impl From<&PersonaSelectionView> for SelectionOut {
    fn from(selection: &PersonaSelectionView) -> Self {
        Self {
            profile_id: selection.persona_id.clone(),
            valid_until: selection.valid_until,
            alternate_avatar_id: selection.alternate_avatar_id.clone(),
        }
    }
}

#[serde_as]
#[derive(Deserialize)]
struct AccountSelectionIn {
    #[serde_as(deserialize_as = "DefaultOnError")]
    #[serde(default)]
    association: Option<SelectionIn>,
}

#[derive(Serialize)]
struct AccountSelectionOut {
    #[serde(skip_serializing_if = "Option::is_none")]
    association: Option<SelectionOut>,
}

#[derive(Debug, Clone)]
enum RoomAssociation {
    Persona(PersonaSelectionView),
    /// Sends as the account, while typed triggers still pick a persona.
    Account,
    Disabled,
}

impl Serialize for RoomAssociation {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Persona(selection) => SelectionOut::from(selection).serialize(serializer),
            Self::Account => serializer.serialize_bool(true),
            Self::Disabled => serializer.serialize_bool(false),
        }
    }
}

#[derive(Deserialize)]
#[serde(untagged)]
enum AssociationIn {
    Off(bool),
    Persona(SelectionIn),
}

impl AssociationIn {
    fn into_association(self) -> Option<RoomAssociation> {
        match self {
            Self::Off(false) => Some(RoomAssociation::Disabled),
            Self::Off(true) => Some(RoomAssociation::Account),
            Self::Persona(selection) => selection.into_view().map(RoomAssociation::Persona),
        }
    }
}

fn account_selection(content: Option<&Value>) -> Option<PersonaSelectionView> {
    AccountSelectionIn::deserialize(content?)
        .ok()?
        .association?
        .into_view()
}

struct SelectionDocuments {
    catalog: Option<Value>,
    account: Option<Value>,
    rooms: Option<Value>,
}

fn room_associations(content: &Value) -> BTreeMap<String, RoomAssociation> {
    #[serde_as]
    #[derive(Deserialize)]
    struct RoomAssociationsIn {
        #[serde_as(deserialize_as = "DefaultOnError<MapSkipError<_, _>>")]
        #[serde(default)]
        associations: BTreeMap<String, AssociationIn>,
    }

    RoomAssociationsIn::deserialize(content)
        .map(|content| content.associations)
        .unwrap_or_default()
        .into_iter()
        .filter_map(|(room_id, association)| Some((room_id, association.into_association()?)))
        .collect()
}

#[derive(Serialize)]
struct RoomAssociationsOut {
    associations: BTreeMap<String, RoomAssociation>,
}

const DEFAULT_PROFILE_ID: &str = "default_profile_id";

fn default_profile_id(content: Option<&Value>) -> Option<String> {
    content?
        .get(DEFAULT_PROFILE_ID)?
        .as_str()
        .map(str::to_owned)
}

/// The document to write, or `None` when it already holds `id`.
fn with_default_profile_id(content: Option<&Value>, id: Option<&str>) -> Option<Value> {
    if default_profile_id(content).as_deref() == id {
        return None;
    }
    let mut object = content
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    match id {
        Some(id) => object.insert(DEFAULT_PROFILE_ID.to_owned(), Value::from(id)),
        None => object.remove(DEFAULT_PROFILE_ID),
    };
    Some(Value::Object(object))
}

fn repointed_default(content: Option<&Value>, from: &str, to: Option<&str>) -> Option<Value> {
    if from.is_empty() || default_profile_id(content).as_deref() != Some(from) {
        return None;
    }
    with_default_profile_id(content, to)
}

fn default_for(association: &RoomAssociation) -> &str {
    match association {
        RoomAssociation::Persona(selection) => &selection.persona_id,
        RoomAssociation::Account | RoomAssociation::Disabled => "",
    }
}

fn default_association(id: &str) -> RoomAssociation {
    if id.is_empty() {
        return RoomAssociation::Account;
    }
    RoomAssociation::Persona(PersonaSelectionView {
        persona_id: id.to_owned(),
        alternate_avatar_id: None,
        valid_until: None,
    })
}

#[cfg(not(target_family = "wasm"))]
fn merged_association(
    default: Option<&str>,
    legacy: Option<RoomAssociation>,
) -> Option<RoomAssociation> {
    legacy.or_else(|| default.map(default_association))
}

fn merged_account(
    default: Option<&str>,
    legacy: Option<PersonaSelectionView>,
) -> Option<PersonaSelectionView> {
    legacy.or_else(|| match default_association(default?) {
        RoomAssociation::Persona(selection) => Some(selection),
        RoomAssociation::Account | RoomAssociation::Disabled => None,
    })
}

fn account_default_to_write(
    legacy: Option<&PersonaSelectionView>,
    default: Option<&str>,
) -> Option<String> {
    let legacy = legacy?;
    (default != Some(legacy.persona_id.as_str())).then(|| legacy.persona_id.clone())
}

fn room_defaults_to_write(
    legacy: &BTreeMap<String, RoomAssociation>,
    defaults: &BTreeMap<String, Option<String>>,
) -> Vec<(String, String)> {
    defaults
        .iter()
        .filter_map(|(room_id, default)| {
            let id = default_for(legacy.get(room_id)?);
            (default.as_deref() != Some(id)).then(|| (room_id.clone(), id.to_owned()))
        })
        .collect()
}

const MAX_FIELD_BYTES: usize = 255;

fn clamp_field(value: &str) -> String {
    value
        .chars()
        .filter(|character| *character != '\0')
        .scan(0usize, |used, character| {
            let next = *used + character.len_utf8();
            if next > MAX_FIELD_BYTES {
                return None;
            }
            *used = next;
            Some(character)
        })
        .collect()
}

#[derive(Serialize)]
struct ProfileOut {
    #[serde(skip_serializing_if = "Option::is_none")]
    id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    displayname: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    avatar_url: Option<String>,
    #[serde(flatten)]
    look: LookOut,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    has_fallback: bool,
}

pub(crate) fn profile_value(profile: &PerMessageProfileView) -> Value {
    let out = ProfileOut {
        id: profile
            .id
            .as_deref()
            .map(clamp_field)
            .filter(|id| !id.is_empty()),
        displayname: profile
            .display_name
            .as_deref()
            .map(str::trim)
            .filter(|name| !name.is_empty())
            .map(clamp_field),
        avatar_url: profile.avatar_url.clone(),
        look: profile.into(),
        has_fallback: profile.has_fallback,
    };
    // Strings, bools and lists of them always serialize.
    serde_json::to_value(out).unwrap_or_default()
}

pub(crate) fn profile_extra_content(profile: &PerMessageProfileView) -> Map<String, Value> {
    [(PER_MESSAGE_PROFILE.to_owned(), profile_value(profile))]
        .into_iter()
        .collect()
}

pub(crate) fn without_fallback(profile: &PerMessageProfileView) -> PerMessageProfileView {
    PerMessageProfileView {
        has_fallback: false,
        ..profile.clone()
    }
}

fn plain_html(text: &str) -> String {
    let escaped = html_escape::encode_text(text);
    let mut out = String::with_capacity(escaped.len());
    let mut chars = escaped.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            ' ' if chars.peek() == Some(&' ') => out.push_str("&nbsp;"),
            '\n' => out.push_str("<br/>"),
            c => out.push(c),
        }
    }
    out
}

pub(crate) fn fallback_body(
    body: &str,
    formatted: Option<&str>,
    profile: &PerMessageProfileView,
    edit: bool,
) -> Option<(String, String)> {
    if !profile.has_fallback {
        return None;
    }
    let name = profile
        .display_name
        .as_deref()
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .map(clamp_field)
        .filter(|name| !name.is_empty())?;

    let plain_prefix = format!("{name}: ");
    let html_prefix = format!(
        "<strong data-mx-profile-fallback>{}: </strong>",
        html_escape::encode_text(&name)
    );

    let (marker, body) = split_edit_marker(body, edit);
    let formatted = formatted.map(|html| split_edit_marker(html, edit).1.to_owned());
    let stripped = body.strip_prefix(&plain_prefix).unwrap_or(body);

    let formatted = match formatted {
        Some(html) if html.starts_with(&html_prefix) => html,
        Some(html) => format!("{html_prefix}{html}"),
        None => format!("{html_prefix}{}", plain_html(stripped)),
    };

    Some((
        format!("{marker}{plain_prefix}{stripped}"),
        format!("{marker}{formatted}"),
    ))
}

pub(crate) fn outgoing_with_fallback(
    body: String,
    formatted: Option<String>,
    profile: &PerMessageProfileView,
) -> (String, Option<String>, PerMessageProfileView) {
    match fallback_body(&body, formatted.as_deref(), profile, false) {
        Some((body, formatted)) => (body, Some(formatted), profile.clone()),
        None => (body, formatted, without_fallback(profile)),
    }
}

pub(crate) fn stamp_profile(content: &mut Value, profile: &PerMessageProfileView) {
    let Some(object) = content.as_object_mut() else {
        return;
    };

    let raw_body = object
        .get("body")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned();
    let raw_formatted = object
        .get("formatted_body")
        .and_then(Value::as_str)
        .map(ToOwned::to_owned);

    let edit = object.contains_key("m.new_content");
    let Some((body, formatted)) = fallback_body(&raw_body, raw_formatted.as_deref(), profile, edit)
    else {
        object.insert(
            PER_MESSAGE_PROFILE.to_owned(),
            profile_value(&without_fallback(profile)),
        );
        return;
    };

    object.insert(PER_MESSAGE_PROFILE.to_owned(), profile_value(profile));
    object.insert("format".to_owned(), "org.matrix.custom.html".into());
    object.insert("formatted_body".to_owned(), formatted.into());
    object.insert("body".to_owned(), body.into());
}

const EDIT_MARKER: &str = "* ";

fn split_edit_marker(value: &str, edit: bool) -> (&str, &str) {
    value
        .strip_prefix(EDIT_MARKER)
        .filter(|_| edit)
        .map_or(("", value), |rest| (EDIT_MARKER, rest))
}

fn catalog_from_backup(backup: &str) -> Option<Value> {
    let parsed: Value = serde_json::from_str(backup).ok()?;
    let catalog = parsed.get(CATALOG_V3)?;
    catalog
        .get("profiles")
        .is_some_and(Value::is_array)
        .then(|| catalog.clone())
}

#[cfg(not(target_family = "wasm"))]
async fn space_associations(
    client: &matrix_sdk::Client,
    room_id: &ruma::RoomId,
    associations: &BTreeMap<String, RoomAssociation>,
) -> Vec<RoomAssociation> {
    let mut rooms = vec![room_id.to_owned()];
    let mut seen = BTreeSet::new();
    let mut selections = Vec::new();
    for _ in 0..=4 {
        let mut parents = Vec::new();
        for room in rooms {
            if !seen.insert(room.clone()) {
                continue;
            }
            if let Some(association) = associations.get(room.as_str()) {
                selections.push(association.clone());
            }
            parents.extend(crate::view::listing_spaces(None, client, &room).await);
        }
        rooms = parents;
        if rooms.is_empty() {
            break;
        }
    }
    selections
}

#[cfg(not(target_family = "wasm"))]
fn persona_profile(
    persona: &PersonaView,
    alternate_avatar_id: Option<&str>,
) -> PerMessageProfileView {
    let avatar_url = alternate_avatar_id
        .and_then(|id| {
            persona
                .alternate_avatars
                .as_ref()?
                .iter()
                .find(|avatar| avatar.id == id)
        })
        .map_or_else(
            || persona.avatar_url.clone(),
            |avatar| Some(avatar.avatar_url.clone()),
        );
    PerMessageProfileView {
        id: Some(persona.id.clone()),
        display_name: sable_model::text::visible_name(persona.display_name.clone()),
        avatar_url,
        pronouns: persona.pronouns.clone(),
        color_on_light: persona.color_on_light.clone(),
        color_on_dark: persona.color_on_dark.clone(),
        has_fallback: false,
        biography: None,
        banner_url: None,
        is_animal: None,
        has_animal: None,
        animal_need: None,
    }
}

#[cfg(not(target_family = "wasm"))]
fn proxied<'catalog>(
    personas: &'catalog [PersonaView],
    body: &str,
) -> Option<(String, &'catalog PersonaView, Option<&'catalog str>)> {
    personas.iter().find_map(|persona| {
        persona.triggers.iter().find_map(|trigger| {
            let text = sable_model::proxy::proxy_body(
                trigger.prefix.as_deref(),
                trigger.suffix.as_deref(),
                trigger.keep_trigger,
                body,
            )?;
            Some((text, persona, trigger.alternate_avatar_id.as_deref()))
        })
    })
}

/// Off when the synced settings cannot be read: shorthands are opt-in.
#[cfg(not(target_family = "wasm"))]
async fn proxying_enabled(client: &matrix_sdk::Client) -> bool {
    const SETTINGS: &str = "moe.sable.next.settings";
    let key = crate::sealed_account_data::cached_key(client).await;
    match crate::sealed_account_data::read_document(client, SETTINGS, true, key).await {
        Ok(settings) => settings
            .content
            .as_ref()
            .and_then(|content| content.pointer("/settings/personaProxying"))
            .and_then(Value::as_bool)
            .unwrap_or(false),
        Err(error) => {
            tracing::warn!("synced settings unavailable for a notification reply: {error}");
            false
        }
    }
}

#[cfg(not(target_family = "wasm"))]
async fn reply_account_data(
    client: &matrix_sdk::Client,
    event_type: GlobalAccountDataEventType,
    fetch: bool,
) -> matrix_sdk::Result<Option<Value>> {
    let raw = if fetch {
        client.account().fetch_account_data(event_type).await?
    } else {
        client.account().account_data_raw(event_type).await?
    };
    raw.map(|raw| raw.deserialize_as::<Value>().map_err(Into::into))
        .transpose()
}

#[cfg(not(target_family = "wasm"))]
async fn reply_catalog(
    client: &matrix_sdk::Client,
    fetch: bool,
) -> matrix_sdk::Result<Option<Value>> {
    match reply_account_data(client, CATALOG_V3.into(), fetch).await? {
        Some(catalog) => Ok(Some(catalog)),
        None => reply_account_data(client, CATALOG_V2.into(), fetch).await,
    }
}

#[cfg(not(target_family = "wasm"))]
pub(crate) async fn notification_reply(
    client: &matrix_sdk::Client,
    room_id: &ruma::RoomId,
    body: &str,
) -> matrix_sdk::Result<(String, Option<PerMessageProfileView>)> {
    let catalog = reply_catalog(client, true).await?;
    let personas = catalog
        .as_ref()
        .map(personas_from_catalog)
        .unwrap_or_default();
    if proxying_enabled(client).await
        && let Some((text, persona, alternate)) = proxied(&personas, body)
    {
        return Ok((text, Some(persona_profile(persona, alternate))));
    }
    let profile = room_profile(client, room_id, catalog.as_ref(), &personas, true).await?;
    Ok((body.to_owned(), profile))
}

/// What a reply without a shorthand goes out as, read from the stored account data.
#[cfg(not(target_family = "wasm"))]
pub(crate) async fn stored_reply_profile(
    client: &matrix_sdk::Client,
    room_id: &ruma::RoomId,
) -> matrix_sdk::Result<Option<PerMessageProfileView>> {
    let catalog = reply_catalog(client, false).await?;
    let personas = catalog
        .as_ref()
        .map(personas_from_catalog)
        .unwrap_or_default();
    room_profile(client, room_id, catalog.as_ref(), &personas, false).await
}

#[cfg(not(target_family = "wasm"))]
async fn room_profile(
    client: &matrix_sdk::Client,
    room_id: &ruma::RoomId,
    catalog: Option<&Value>,
    personas: &[PersonaView],
    fetch: bool,
) -> matrix_sdk::Result<Option<PerMessageProfileView>> {
    let mut associations = reply_account_data(client, selection_event("roomassociation"), fetch)
        .await?
        .as_ref()
        .map(room_associations)
        .unwrap_or_default();
    let room_default = match client.get_room(room_id) {
        Some(room) if !room.is_space() => room
            .account_data(CATALOG_V3.into())
            .await?
            .and_then(|raw| raw.get_field::<Value>("content").ok().flatten())
            .and_then(|content| default_profile_id(Some(&content))),
        _ => None,
    };
    if let Some(own) = merged_association(
        room_default.as_deref(),
        associations.remove(room_id.as_str()),
    ) {
        associations.insert(room_id.to_string(), own);
    }
    if matches!(
        associations.get(room_id.as_str()),
        Some(RoomAssociation::Account | RoomAssociation::Disabled)
    ) {
        return Ok(None);
    }
    let legacy_account = reply_account_data(client, selection_event("globalassociation"), fetch)
        .await?
        .as_ref()
        .and_then(|content| {
            AccountSelectionIn::deserialize(content)
                .ok()?
                .association?
                .into_view()
        });
    let account = merged_account(default_profile_id(catalog).as_deref(), legacy_account);
    let mut selections = space_associations(client, room_id, &associations).await;
    selections.extend(account.map(RoomAssociation::Persona));
    let now = crate::now_ms();
    for association in selections {
        let selection = match association {
            RoomAssociation::Account | RoomAssociation::Disabled => break,
            RoomAssociation::Persona(selection) => selection,
        };
        if selection.valid_until.is_some_and(|until| until <= now) {
            continue;
        }
        if let Some(persona) = personas
            .iter()
            .find(|profile| profile.id == selection.persona_id)
        {
            return Ok(Some(persona_profile(
                persona,
                selection.alternate_avatar_id.as_deref(),
            )));
        }
    }
    Ok(None)
}

impl SignedIn {
    async fn persona_account_data(
        &self,
        event_type: GlobalAccountDataEventType,
        fetch: bool,
    ) -> Result<Option<Value>, RpcError> {
        let raw = if fetch {
            self.global_account_data(event_type, "personas: fetch_account_data")
                .await?
        } else {
            let client = self.client();
            self.core()
                .with_open_stores(async || client.account().account_data_raw(event_type).await)
                .await
                .or_failed(self.core(), "personas: stored_account_data")?
        };
        let Some(raw) = raw else {
            return Ok(None);
        };

        match raw.deserialize_as::<Value>() {
            Ok(content @ Value::Object(_)) => Ok(Some(content)),
            Ok(_) => Err(self
                .core()
                .failed("personas_deserialize", "the document is not a JSON object")),
            Err(error) => Err(self.core().rpc_error("personas_deserialize", &error)),
        }
    }

    async fn catalog_document(&self, fetch: bool) -> Result<Option<Value>, RpcError> {
        self.persona_account_data(GlobalAccountDataEventType::from(CATALOG_V3), fetch)
            .await
    }

    async fn personas_in(
        &self,
        catalog: Option<&Value>,
        fetch: bool,
    ) -> Result<Vec<PersonaView>, RpcError> {
        if let Some(content) = catalog
            && content.get("profiles").is_some()
        {
            return Ok(personas_from_catalog(content));
        }

        let Some(content) = self
            .persona_account_data(GlobalAccountDataEventType::from(CATALOG_V2), fetch)
            .await?
        else {
            return Ok(Vec::new());
        };

        let personas = personas_from_catalog(&content);
        if personas.is_empty() || !fetch {
            return Ok(personas);
        }

        self.save_personas(catalog.cloned(), &personas).await?;
        Ok(personas)
    }

    /// A backup file is the v3 catalog event wrapped under its own type.
    pub(crate) async fn persona_backup(&self) -> Result<String, RpcError> {
        let content = self
            .persona_account_data(GlobalAccountDataEventType::from(CATALOG_V3), true)
            .await?;
        serde_json::to_string_pretty(&json!({ CATALOG_V3: content }))
            .or_failed(self.core(), "persona_backup")
    }

    pub(crate) async fn restore_persona_backup(&self, backup: &str) -> Result<(), RpcError> {
        let _guard = self.state().account_data_writes.lock().await;
        let catalog = catalog_from_backup(backup).ok_or(RpcCode::InvalidBackup)?;
        self.put_global_account_data(
            GlobalAccountDataEventType::from(CATALOG_V3),
            &catalog,
            "restore_persona_backup",
        )
        .await
    }

    async fn save_personas(
        &self,
        catalog: Option<Value>,
        personas: &[PersonaView],
    ) -> Result<(), RpcError> {
        let profiles = serde_json::to_value(CatalogOut {
            profiles: personas.iter().map(Into::into).collect(),
        })
        .or_failed(self.core(), "personas")?;
        let mut catalog = match catalog {
            Some(Value::Object(catalog)) => catalog,
            _ => Map::new(),
        };
        if let Value::Object(profiles) = profiles {
            catalog.extend(profiles);
        }
        self.set_account_data(CATALOG_V3, &Value::Object(catalog))
            .await
    }

    async fn set_global_default(&self, id: Option<&str>) -> Result<(), RpcError> {
        self.update_account_data_locked(&[CATALOG_V3], "personas", async |current| {
            Ok(with_default_profile_id(current.as_ref(), id))
        })
        .await
        .map(drop)
    }

    fn selection_room(&self, room_id: &str) -> Option<Room> {
        let room_id = ruma::RoomId::parse(room_id).ok()?;
        self.client()
            .get_room(&room_id)
            .filter(|room| !room.is_space())
    }

    async fn room_catalog(&self, room: &Room) -> Result<Option<Value>, RpcError> {
        Ok(self
            .core()
            .with_open_stores(async || room.account_data(CATALOG_V3.into()).await)
            .await
            .or_failed(self.core(), "personas: room_account_data")?
            .and_then(|raw| raw.get_field::<Value>("content").ok().flatten()))
    }

    async fn put_room_catalog(&self, room: &Room, content: &Value) -> Result<(), RpcError> {
        self.put_room_account_data(room, CATALOG_V3, content, "personas")
            .await
    }

    async fn set_room_default(&self, room: &Room, id: Option<&str>) -> Result<(), RpcError> {
        let current = self.room_catalog(room).await?;
        match with_default_profile_id(current.as_ref(), id) {
            Some(content) => self.put_room_catalog(room, &content).await,
            None => Ok(()),
        }
    }

    async fn room_defaults(&self) -> Result<BTreeMap<String, Option<String>>, RpcError> {
        let mut defaults = BTreeMap::new();
        for room in self.client().joined_rooms() {
            if room.is_space() {
                continue;
            }
            let default = default_profile_id(self.room_catalog(&room).await?.as_ref());
            defaults.insert(room.room_id().to_string(), default);
        }
        Ok(defaults)
    }

    async fn selection_documents(&self, fetch: bool) -> Result<SelectionDocuments, RpcError> {
        Ok(SelectionDocuments {
            catalog: self.catalog_document(fetch).await?,
            account: self
                .persona_account_data(selection_event("globalassociation"), fetch)
                .await?,
            rooms: self
                .persona_account_data(selection_event("roomassociation"), fetch)
                .await?,
        })
    }

    async fn sync_selections(&self, documents: &mut SelectionDocuments) -> Result<(), RpcError> {
        if let Some(id) = account_default_to_write(
            account_selection(documents.account.as_ref()).as_ref(),
            default_profile_id(documents.catalog.as_ref()).as_deref(),
        ) && let Some(catalog) = with_default_profile_id(documents.catalog.as_ref(), Some(&id))
        {
            self.set_account_data(CATALOG_V3, &catalog).await?;
            documents.catalog = Some(catalog);
        }

        let legacy = documents
            .rooms
            .as_ref()
            .map(room_associations)
            .unwrap_or_default();
        for (room_id, id) in room_defaults_to_write(&legacy, &self.room_defaults().await?) {
            if let Some(room) = self.selection_room(&room_id) {
                self.set_room_default(&room, Some(&id)).await?;
            }
        }
        Ok(())
    }

    async fn catalog_view(
        &self,
        documents: &SelectionDocuments,
        fetch: bool,
    ) -> Result<PersonaCatalogView, RpcError> {
        let mut associations = documents
            .rooms
            .as_ref()
            .map(room_associations)
            .unwrap_or_default();
        for (room_id, default) in self.room_defaults().await? {
            if let Some(default) = default {
                associations
                    .entry(room_id)
                    .or_insert_with(|| default_association(&default));
            }
        }

        let mut rooms = BTreeMap::new();
        let mut account_rooms = Vec::new();
        let mut disabled_rooms = Vec::new();
        for (room_id, association) in associations {
            match association {
                RoomAssociation::Persona(selection) => {
                    rooms.insert(room_id, selection);
                }
                RoomAssociation::Account => account_rooms.push(room_id),
                RoomAssociation::Disabled => disabled_rooms.push(room_id),
            }
        }

        Ok(PersonaCatalogView {
            personas: self.personas_in(documents.catalog.as_ref(), fetch).await?,
            account: merged_account(
                default_profile_id(documents.catalog.as_ref()).as_deref(),
                account_selection(documents.account.as_ref()),
            ),
            rooms,
            account_rooms,
            disabled_rooms,
        })
    }

    pub(crate) async fn stored_personas(&self) -> Result<PersonaCatalogView, RpcError> {
        self.catalog_view(&self.selection_documents(false).await?, false)
            .await
    }

    pub(crate) async fn personas(&self) -> Result<PersonaCatalogView, RpcError> {
        let _guard = self.state().account_data_writes.lock().await;
        match self.selection_documents(true).await {
            Ok(mut documents) => {
                if let Err(error) = self.sync_selections(&mut documents).await {
                    tracing::warn!(
                        ?error,
                        "persona selections could not be synced with MSC4461"
                    );
                }
                match self.catalog_view(&documents, true).await {
                    Ok(catalog) => return Ok(catalog),
                    Err(error) => tracing::warn!(
                        ?error,
                        "using the stored persona catalog after a fetch failed"
                    ),
                }
            }
            Err(error) => tracing::warn!(
                ?error,
                "using the stored persona catalog after a fetch failed"
            ),
        }
        self.catalog_view(&self.selection_documents(false).await?, false)
            .await
    }

    pub(crate) async fn save_persona(
        &self,
        SaveParams {
            persona,
            base_persona,
            previous_id,
        }: SaveParams,
    ) -> Result<Vec<PersonaView>, RpcError> {
        let _guard = self.state().account_data_writes.lock().await;
        let replaced = previous_id.unwrap_or_else(|| persona.id.clone());
        let catalog = self.catalog_document(true).await?;
        let mut personas = self.personas_in(catalog.as_ref(), true).await?;

        personas.retain(|existing| existing.id != persona.id || existing.id == replaced);
        match personas.iter_mut().find(|existing| existing.id == replaced) {
            Some(existing) => {
                merge_persona(existing, &base_persona, &persona);
                existing.id.clone_from(&persona.id);
            }
            None => personas.push(persona.clone()),
        }

        self.save_personas(catalog, &personas).await?;
        if replaced != persona.id {
            self.repoint_selections(&replaced, Some(&persona.id))
                .await?;
        }

        Ok(personas)
    }

    pub(crate) async fn remove_persona(&self, id: &str) -> Result<Vec<PersonaView>, RpcError> {
        let _guard = self.state().account_data_writes.lock().await;
        let catalog = self.catalog_document(true).await?;
        let mut personas = self.personas_in(catalog.as_ref(), true).await?;
        personas.retain(|persona| persona.id != id);

        self.save_personas(catalog, &personas).await?;
        self.repoint_selections(id, None).await?;

        Ok(personas)
    }

    pub(crate) async fn reorder_personas(
        &self,
        ReorderParams { ids }: ReorderParams,
    ) -> Result<Vec<PersonaView>, RpcError> {
        let _guard = self.state().account_data_writes.lock().await;
        let catalog = self.catalog_document(true).await?;
        let personas = self.personas_in(catalog.as_ref(), true).await?;
        let mut reordered = Vec::with_capacity(personas.len());
        for id in ids {
            if let Some(persona) = personas.iter().find(|persona| persona.id == id)
                && !reordered
                    .iter()
                    .any(|existing: &PersonaView| existing.id == id)
            {
                reordered.push(persona.clone());
            }
        }
        let remaining = personas
            .into_iter()
            .filter(|persona| !reordered.iter().any(|existing| existing.id == persona.id))
            .collect::<Vec<_>>();
        reordered.extend(remaining);
        self.save_personas(catalog, &reordered).await?;
        Ok(reordered)
    }

    async fn repoint_selections(&self, from: &str, to: Option<&str>) -> Result<(), RpcError> {
        self.update_account_data_locked(&[CATALOG_V3], "personas", async |current| {
            Ok(repointed_default(current.as_ref(), from, to))
        })
        .await?;
        for room in self.client().joined_rooms() {
            if room.is_space() {
                continue;
            }
            if let Some(content) =
                repointed_default(self.room_catalog(&room).await?.as_ref(), from, to)
            {
                self.put_room_catalog(&room, &content).await?;
            }
        }
        self.update_account_data_locked(
            &[&selection_type("globalassociation")],
            "personas",
            async |current| {
                let Some(account) = current.as_ref().and_then(|content| {
                    AccountSelectionIn::deserialize(content)
                        .ok()?
                        .association?
                        .into_view()
                }) else {
                    return Ok(None);
                };
                if account.persona_id != from {
                    return Ok(None);
                }
                let selection = to.map(|id| PersonaSelectionView {
                    persona_id: id.to_owned(),
                    alternate_avatar_id: account.alternate_avatar_id,
                    valid_until: account.valid_until,
                });
                serde_json::to_value(AccountSelectionOut {
                    association: selection.as_ref().map(Into::into),
                })
                .map(Some)
                .or_failed(self.core(), "personas")
            },
        )
        .await?;

        self.edit_room_selections(|rooms| {
            let affected: Vec<String> = rooms
                .iter()
                .filter(|(_, association)| {
                    matches!(association, RoomAssociation::Persona(selection) if selection.persona_id == from)
                })
                .map(|(room_id, _)| room_id.clone())
                .collect();
            if affected.is_empty() {
                return false;
            }

            for room_id in affected {
                match to {
                    Some(id) => {
                        if let Some(RoomAssociation::Persona(selection)) = rooms.get_mut(&room_id) {
                            id.clone_into(&mut selection.persona_id);
                        }
                    }
                    None => {
                        rooms.remove(&room_id);
                    }
                }
            }
            true
        })
        .await
    }

    async fn edit_room_selections(
        &self,
        edit: impl FnOnce(&mut BTreeMap<String, RoomAssociation>) -> bool,
    ) -> Result<(), RpcError> {
        self.update_account_data_locked(
            &[&selection_type("roomassociation")],
            "personas",
            async |current| {
                let mut rooms = current.as_ref().map(room_associations).unwrap_or_default();
                let before = serde_json::to_value(&rooms).ok();
                if !edit(&mut rooms) || serde_json::to_value(&rooms).ok() == before {
                    return Ok(None);
                }
                serde_json::to_value(RoomAssociationsOut {
                    associations: rooms,
                })
                .map(Some)
                .or_failed(self.core(), "personas")
            },
        )
        .await
        .map(drop)
    }

    pub(crate) async fn set_persona_selection(
        &self,
        SetSelectionParams {
            room_id,
            persona_id,
            valid_until,
            alternate_avatar_id,
        }: SetSelectionParams,
    ) -> Result<(), RpcError> {
        let _guard = self.state().account_data_writes.lock().await;
        let selection = persona_id.map(|persona_id| PersonaSelectionView {
            persona_id,
            alternate_avatar_id,
            valid_until,
        });

        let default = selection
            .as_ref()
            .map(|selection| selection.persona_id.clone());

        let Some(room_id) = room_id else {
            self.set_global_default(default.as_deref()).await?;
            let content = serde_json::to_value(AccountSelectionOut {
                association: selection.as_ref().map(Into::into),
            })
            .or_failed(self.core(), "personas")?;
            return self
                .update_account_data_locked(
                    &[&selection_type("globalassociation")],
                    "personas",
                    async |current| {
                        let held = serde_json::to_value(AccountSelectionOut {
                            association: account_selection(current.as_ref())
                                .as_ref()
                                .map(Into::into),
                        })
                        .ok();
                        Ok((held.as_ref() != Some(&content)).then_some(content))
                    },
                )
                .await
                .map(drop);
        };

        if let Some(room) = self.selection_room(room_id.as_str()) {
            self.set_room_default(&room, default.as_deref()).await?;
        }

        self.edit_room_selections(|rooms| {
            match selection {
                Some(selection) => {
                    rooms.insert(room_id.to_string(), RoomAssociation::Persona(selection));
                }
                None => {
                    rooms.remove(room_id.as_str());
                }
            }
            true
        })
        .await
    }

    pub(crate) async fn disable_room_personas(
        &self,
        DisableRoomParams { room_id }: DisableRoomParams,
    ) -> Result<(), RpcError> {
        let _guard = self.state().account_data_writes.lock().await;
        if let Some(room) = self.selection_room(room_id.as_str()) {
            self.set_room_default(&room, Some("")).await?;
        }
        self.edit_room_selections(|rooms| {
            rooms.insert(room_id.to_string(), RoomAssociation::Disabled);
            true
        })
        .await
    }

    pub(crate) async fn account_room_personas(
        &self,
        AccountRoomParams { room_id }: AccountRoomParams,
    ) -> Result<(), RpcError> {
        let _guard = self.state().account_data_writes.lock().await;
        if let Some(room) = self.selection_room(room_id.as_str()) {
            self.set_room_default(&room, Some("")).await?;
        }
        self.edit_room_selections(|rooms| {
            rooms.insert(room_id.to_string(), RoomAssociation::Account);
            true
        })
        .await
    }
}

fn merge_persona(current: &mut PersonaView, base: &PersonaView, incoming: &PersonaView) {
    let (Ok(Value::Object(base)), Ok(Value::Object(incoming)), Ok(Value::Object(mut merged))) = (
        serde_json::to_value(base),
        serde_json::to_value(incoming),
        serde_json::to_value(&*current),
    ) else {
        return;
    };
    for (field, value) in incoming {
        if base.get(&field) != Some(&value) {
            merged.insert(field, value);
        }
    }
    if let Ok(persona) = serde_json::from_value(Value::Object(merged)) {
        *current = persona;
    }
}

fn ensure_empty_mentions(content: &mut Value) {
    if let Some(object) = content.as_object_mut() {
        object
            .entry("m.mentions")
            .or_insert_with(|| serde_json::json!({}));
    }
}

#[cfg(test)]
#[path = "personas_tests.rs"]
mod tests;

impl Core {
    pub(crate) fn check_persona_backup(backup: &str) -> Result<(), RpcError> {
        catalog_from_backup(backup)
            .map(drop)
            .ok_or_else(|| RpcCode::InvalidBackup.into())
    }

    pub(crate) async fn edit_local_message(
        &self,
        room: &Room,
        transaction_id: &TransactionId,
        message: RoomMessageEventContentWithoutRelation,
        profile: Option<&PerMessageProfileView>,
    ) -> Result<bool, RpcError> {
        let (echoes, _updates) = room
            .send_queue()
            .subscribe()
            .await
            .or_failed(self, "edit_local_message")?;

        let Some((serialized, handle)) = echoes.into_iter().find_map(|echo| {
            if echo.transaction_id != *transaction_id {
                return None;
            }
            match echo.content {
                LocalEchoContent::Event {
                    serialized_event,
                    send_handle,
                    ..
                } => Some((serialized_event, send_handle)),
                _ => None,
            }
        }) else {
            return Ok(false);
        };

        let previous = serialized
            .raw()
            .0
            .deserialize_as_unchecked::<Value>()
            .or_failed(self, "edit_local_message")?;
        let mut value = serde_json::to_value(&message).or_failed(self, "edit_local_message")?;
        if let Some(object) = value.as_object_mut() {
            for key in [
                "m.relates_to",
                crate::link_previews::BUNDLED_LINK_PREVIEWS,
                crate::link_previews::LEGACY_BUNDLED_LINK_PREVIEWS,
            ] {
                if let Some(retained) = previous.get(key) {
                    object.insert(key.to_owned(), retained.clone());
                }
            }
        }
        if let Some(profile) = profile {
            stamp_profile(&mut value, profile);
        }
        ensure_empty_mentions(&mut value);

        let raw = Raw::<AnyMessageLikeEventContent>::from_json_string(value.to_string())
            .or_failed(self, "edit_local_message")?;

        handle
            .edit_raw(raw, "m.room.message".to_owned())
            .await
            .or_failed(self, "edit_local_message")
    }

    pub(crate) async fn edit_with_persona(
        &self,
        room: &Room,
        content: &AnyMessageLikeEventContent,
        profile: Option<&PerMessageProfileView>,
        forum_title: Option<String>,
        retained: Map<String, Value>,
    ) -> Result<(), RpcError> {
        let event_type = content.event_type().to_string();
        let title = crate::outgoing::forum_title_value(forum_title);
        let mut value = serde_json::to_value(content).or_failed(self, "edit_with_persona")?;

        let update = |content: &mut Value| {
            if let Some(profile) = profile {
                stamp_profile(content, profile);
            } else if let Some(object) = content.as_object_mut() {
                object.remove(PER_MESSAGE_PROFILE);
                object.remove("m.per_message_profile");
            }
            ensure_empty_mentions(content);
            if let (Some(title), Some(object)) = (&title, content.as_object_mut()) {
                object.insert(crate::view::FORUM_TITLE.to_owned(), title.clone());
            }
        };
        update(&mut value);
        if let Some(content) = value.get_mut("m.new_content") {
            update(content);
            if let Some(object) = content.as_object_mut() {
                object.extend(retained);
            }
        }

        let raw = Raw::<AnyMessageLikeEventContent>::from_json_string(value.to_string())
            .or_failed(self, "edit_with_persona")?;

        room.send_queue()
            .send_raw(raw, event_type)
            .await
            .or_failed(self, "edit_with_persona")?;

        Ok(())
    }
}
