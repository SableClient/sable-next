use matrix_sdk::RoomState;
use matrix_sdk::ruma::{
    OwnedDeviceId, OwnedEventId, OwnedMxcUri, OwnedRoomAliasId, OwnedRoomId, OwnedServerName,
    OwnedUserId,
};
pub use sable_model::calendar::{CalendarRsvpView, RsvpStatusView};
pub use sable_model::emote_picker::{
    ImageSourcePackView, ImageUsageView, PackImageInfoView, PackImageView,
};
pub use sable_model::event_preview::ReplyFallbackView;
pub use sable_model::html::PreviewEmote;
pub use sable_model::markdown::{ComposerContent, ComposerMentions, ComposerPill};
pub use sable_model::member_look::{FieldEdit, PronounView};
pub use sable_model::notifications::NotificationModeView;
pub use sable_model::power_levels::{PowerLevelAction, PowerLevelLocation, RoomPowerLevelsView};
pub use sable_model::search_filter::{SearchAttachment, SearchFilter};
pub use sable_model::sidebar::SidebarItemView;
pub use sable_model::slash::{GestureView, MessageKind};
pub use sable_model::space_graph::RoomSpacesView;
pub use sable_model::spaces::{RoomJoinRuleView, SpaceChildEdge};
use serde::{Deserialize, Serialize};

use matrix_sdk::ruma::room::RoomType;

pub(crate) const FORUM_ROOM_TYPE: &str = "pl.chrome.forum";
pub(crate) const CALENDAR_ROOM_TYPE: &str = "chat.commet.calendar";
const POLICY_ROOM_TYPE: &str = "m.policy";
const POLICY_ROOM_TYPE_UNSTABLE: &str = "support.feline.policy.lists.msc.v1";

/// Room types that Sable supports.
#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum RoomKind {
    /// No room type
    Text,
    /// `m.space`
    Space,
    /// `org.matrix.msc3417.call`
    Voice,
    /// `pl.chrome.forum`
    Forum,
    /// `chat.commet.calendar`
    Calendar,
    /// `m.policy` / `support.feline.policy.lists.msc.v1`
    Policy,
}

impl RoomKind {
    /// Create a [`RoomKind`] from a [`RoomType`].
    ///
    /// Returns None if the room type is unsupported by Sable.
    #[must_use]
    pub fn from_room_type(room_type: Option<&RoomType>) -> Option<Self> {
        match room_type {
            None => Some(Self::Text),
            Some(RoomType::Space) => Some(Self::Space),
            Some(RoomType::Call) => Some(Self::Voice),
            Some(other) if other.as_str() == FORUM_ROOM_TYPE => Some(Self::Forum),
            Some(other) if other.as_str() == CALENDAR_ROOM_TYPE => Some(Self::Calendar),
            Some(other) if other.as_str() == POLICY_ROOM_TYPE => Some(Self::Policy),
            Some(other) if other.as_str() == POLICY_ROOM_TYPE_UNSTABLE => Some(Self::Policy),
            Some(_) => None,
        }
    }

    /// Convert this [`RoomKind`] to a [`RoomType`].
    #[must_use]
    pub fn as_room_type(&self) -> Option<RoomType> {
        match self {
            Self::Text => None,
            Self::Space => Some(RoomType::Space),
            Self::Voice => Some(RoomType::Call),
            Self::Forum => Some(RoomType::from(FORUM_ROOM_TYPE)),
            Self::Calendar => Some(RoomType::from(CALENDAR_ROOM_TYPE)),
            Self::Policy => Some(RoomType::from(POLICY_ROOM_TYPE)),
        }
    }
}

#[derive(Debug, Deserialize)]
#[sable_macros::wire]
pub struct Outgoing {
    #[serde(default)]
    pub thread_root: Option<OwnedEventId>,
    #[serde(default)]
    pub in_reply_to: Option<OwnedEventId>,
    #[serde(default)]
    pub silent_reply: bool,
    #[serde(default)]
    pub mentions: Vec<OwnedUserId>,
    #[serde(default)]
    pub mentions_room: bool,
    #[serde(default)]
    pub persona: Option<PerMessageProfileView>,
}

#[derive(Debug, Deserialize)]
#[sable_macros::wire]
pub struct SendAttachmentRequest {
    pub room_id: OwnedRoomId,
    pub filename: String,
    pub mime: String,
    #[serde(default)]
    pub caption: Option<String>,
    #[serde(default)]
    pub formatted_caption: Option<String>,
    #[serde(default)]
    pub info: Option<AttachmentInfoView>,
    #[serde(flatten)]
    pub outgoing: Outgoing,
    #[serde(default)]
    pub spoiler: bool,
    #[serde(default)]
    pub alt: Option<String>,
}

#[derive(Debug, Deserialize)]
#[sable_macros::wire]
pub struct SendGalleryRequest {
    pub room_id: OwnedRoomId,
    pub attachments: Vec<GalleryAttachmentView>,
    #[serde(default)]
    pub caption: Option<String>,
    #[serde(default)]
    pub formatted_caption: Option<String>,
    #[serde(flatten)]
    pub outgoing: Outgoing,
}

#[derive(Debug, Deserialize)]
#[sable_macros::wire]
pub struct GalleryAttachmentView {
    pub filename: String,
    pub mime: String,
    #[serde(default)]
    pub info: Option<AttachmentInfoView>,
    #[serde(default)]
    pub spoiler: bool,
    #[serde(default)]
    pub alt: Option<String>,
}

/// Stable serialized codes. The last four words match the platform ports, so a
/// core failure and a capability failure read alike.
#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
#[serde(tag = "code", rename_all = "snake_case")]
pub enum RpcCode {
    NotLoggedIn,
    UnknownSubscription,
    UnknownCall,
    NoCallFocus,
    InvalidPaginationDirection,
    UnknownRoom,
    UnknownHomeserver,
    UnknownLocalEcho,
    /// `stages` are the `m.login.*` types offered. With `m.login.password` the
    /// command can be retried carrying one, otherwise the user must finish on
    /// the homeserver.
    InteractiveAuthRequired {
        stages: Vec<String>,
    },
    UnknownVerification,
    /// A scanned code that is not a Matrix verification code.
    InvalidVerificationCode,
    InvalidMedia,
    MessageTooLarge,
    /// A poll needs a question and between 1 and 20 answers.
    InvalidPoll,
    InvalidLocation,
    InvalidKeyExport,
    EncryptedScheduleUnsupported,
    DelayedEventsUnsupported,
    SlidingSyncUnsupported,
    AccountLocked,
    AccountSuspended,
    /// MSC2545 allows `[a-zA-Z0-9-_]`, at most 100 bytes, each once per pack.
    InvalidShortcode {
        shortcode: String,
    },
    /// A file that is not a backup this app wrote.
    InvalidBackup,
    /// Not an `http` or `https` URL.
    InvalidUrl,
    /// Matrix JSON integers must fit in ±(2^53 - 1).
    IntegerOutOfRange,
    /// A search filter naming something that is not a room or user id.
    InvalidSearchFilter,
    /// A sealed document this device cannot open, so writing it would erase
    /// what the other devices stored.
    DocumentLocked,
    /// A key backup this device cannot unlock is already on the server.
    BackupExists,
    /// A key backup this device can read is turned off for the whole account (MSC4287).
    BackupPaused,
    /// Secret storage no longer matches the account's identity.
    KeyStorageOutOfSync,
    /// Static: safe to hide UI.
    Unsupported,
    /// Retryable: keep UI.
    Unavailable,
    /// The server answered 404: asking again will not find it.
    MediaNotFound,
    /// The homeserver answered 404: asking again will not find it.
    NotFound,
    /// The media's server keeps failing; asking again before this is pointless.
    MediaServerUnavailable {
        retry_after_ms: u64,
    },
    /// Refused, recoverable by user action.
    Denied,
    Banned {
        reason: Option<String>,
    },
    RateLimited {
        retry_after_ms: Option<u64>,
    },
    RegistrationUnavailable,
    UsernameTaken,
    InvalidUsername,
    InvalidEmail,
    UnknownEmail,
    EmailVerificationFailed,
    WeakPassword,
    RegistrationStageFailed {
        stage: String,
    },
    /// The homeserver advertises OAuth endpoints that cannot be reached.
    AuthProviderUnreachable,
    /// Also in the core's log under `log_id`.
    Failed {
        log_id: String,
    },
}

/// What a command rejects with. The UI acts on the code, the report is the
/// detail of the error the code came from, for the console and Sentry.
#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct RpcError {
    #[serde(flatten)]
    pub code: RpcCode,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "typegen", specta(optional))]
    pub report: Option<Box<ErrorReportView>>,
}

impl From<RpcCode> for RpcError {
    fn from(code: RpcCode) -> Self {
        Self { code, report: None }
    }
}

#[derive(Debug, Clone, Default, Serialize)]
#[sable_macros::wire]
pub struct ErrorReportView {
    pub frames: Vec<ErrorFrameView>,
    pub http: Option<HttpFailureView>,
    /// The `tracing` spans the failure happened in, innermost first.
    pub span_trace: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct ErrorFrameView {
    pub message: String,
    pub location: Option<String>,
    /// The error's `Debug` output, which names the variant and its fields.
    pub debug: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct HttpFailureView {
    pub status: Option<u16>,
    pub errcode: Option<String>,
    pub message: Option<String>,
    /// A body that was not a standard Matrix error.
    pub body: Option<String>,
    /// Without its query, which can carry tokens.
    pub url: Option<String>,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum PaginationDirection {
    Backward,
    Forward,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum RegistrationResultView {
    Complete {
        user_id: OwnedUserId,
    },
    Fallback {
        stage: String,
        fallback_url: String,
        completed: Vec<String>,
        total_stages: usize,
    },
    Email {
        email: Option<String>,
        submit_url: Option<String>,
        can_complete_out_of_band: bool,
        verified: bool,
        completed: Vec<String>,
        total_stages: usize,
    },
}

/// Pushed, unsolicited. Never a reply to a command.
#[derive(Debug, Serialize)]
#[sable_macros::wire]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum CoreEvent {
    /// A failure the core logged under `log_id`, for whoever reports errors.
    Failure {
        log_id: String,
        context: String,
        report: Box<ErrorReportView>,
    },
    Rtc {
        session_id: String,
        purpose: RtcPurpose,
        sender: bool,
        signal: RtcSignal,
    },
    AccountLockChanged {
        account_id: String,
        locked: bool,
    },
    SyncStatus(SyncStatus),
    SessionEnded {
        reason: String,
    },
    SessionTokensRefreshed,

    /// One batch is one render, so it stays batched all the way to the UI.
    RoomListDiff {
        subscription: SubscriptionId,
        diffs: Vec<VectorDiff<RoomListItemView>>,
        /// Built from the rows after `diffs`.
        sections: Option<RoomSectionsUpdate>,
    },
    TimelineDiff {
        subscription: SubscriptionId,
        diffs: Vec<VectorDiff<TimelineItemView>>,
    },
    /// Changes apply in order to the list the subscription opened with.
    MemberListDiff {
        subscription: SubscriptionId,
        changes: Vec<MemberListChange>,
    },
    PinnedViewDiff {
        subscription: SubscriptionId,
        changes: Vec<PinnedViewChange>,
    },
    /// Every location currently shared live in the room the subscription opened on.
    LiveLocationsView {
        subscription: SubscriptionId,
        shares: Vec<LiveLocationView>,
    },
    /// The rules in force for the room the subscription opened on, `None` when there are none.
    RoomRulesView {
        subscription: SubscriptionId,
        rules: Option<RoomRulesView>,
        failed: bool,
    },
    ThreadSidebarViewDiff {
        subscription: SubscriptionId,
        changes: Vec<ThreadSidebarChange>,
    },
    /// Whether the space the subscription opened on hides bridge badges for everyone.
    SpaceBridgeBadgesView {
        subscription: SubscriptionId,
        hidden: bool,
    },
    SpaceNotificationsViewChanged {
        subscription: SubscriptionId,
        notifications: SpaceNotificationsView,
    },
    BookmarksViewChanged {
        subscription: SubscriptionId,
        bookmarks: Vec<BookmarkView>,
    },
    JoinRequestsViewChanged {
        subscription: SubscriptionId,
        requests: JoinRequestsView,
    },
    ThreadsViewDiff {
        subscription: SubscriptionId,
        change: ThreadsChange,
    },
    TimelinePagination {
        subscription: SubscriptionId,
        loading: bool,
        reached_start: bool,
    },
    TimelineAggregations {
        subscription: SubscriptionId,
        items: Vec<TimelineItemView>,
    },

    /// Our own user excluded. Absolute, so an empty list replaces the previous
    /// one. Sent for every joined room, since a room list row shows it too.
    Typing {
        room_id: OwnedRoomId,
        user_ids: Vec<OwnedUserId>,
    },

    /// Pushed on every change, so the UI never polls to notice it is verified.
    EncryptionStatus {
        status: EncryptionStatusView,
    },
    KeyBackupDownload {
        download: KeyBackupDownloadView,
    },

    DevicesChanged {
        devices: Vec<DeviceView>,
    },

    /// Every media upload in flight in this session, replaced whole on change.
    UploadsChanged {
        uploads: UploadsView,
    },

    /// Every listed task of this session, replaced whole on change.
    TasksChanged {
        tasks: Vec<TaskView>,
    },

    /// Fetched once per session start. `None` when the homeserver has no OAuth.
    #[serde(rename = "oauth_metadata")]
    OAuthMetadata {
        metadata: Option<OAuthMetadataView>,
    },

    SearchCoverage {
        coverage: SearchCoverageView,
    },

    SearchSharing {
        sharing: SearchSharingView,
    },

    Notification {
        notification: NotificationView,
    },

    NotificationSettingsChanged,

    InboxViewDiff {
        subscription: SubscriptionId,
        diffs: Vec<VectorDiff<InboxItemView>>,
        /// As it stands after `diffs`.
        status: InboxStatusView,
    },

    AccountDataChanged {
        event_type: String,
    },

    PersonasChanged,

    SpaceSidebarChanged {
        items: Vec<SidebarItemView>,
    },

    RoomWidgetsChanged {
        room_id: OwnedRoomId,
    },
    WidgetRoomEvent {
        event: serde_json::Value,
    },
    WidgetToDevice {
        event: serde_json::Value,
        encrypted: bool,
    },
    /// The calendar of the room the subscription opened on, `None` until a read worked.
    CalendarView {
        subscription: SubscriptionId,
        calendar: Option<CalendarView>,
        failed: bool,
    },

    RoomCosmeticsChanged {
        room_id: OwnedRoomId,
    },

    PowerLevelsChanged {
        room_id: OwnedRoomId,
    },

    NicknamesChanged {
        user_ids: Vec<OwnedUserId>,
    },

    ProfileChanged {
        room_id: OwnedRoomId,
        user_id: OwnedUserId,
        display_name: Option<String>,
        avatar_url: Option<String>,
    },

    /// A member event of any kind arrived: join, leave, kick, ban, invite or a profile change.
    MembersChanged {
        room_id: OwnedRoomId,
        /// The member as of this event. `None` asks for a full reload.
        member: Option<MemberView>,
    },

    BotCommandsChanged {
        room_id: OwnedRoomId,
    },

    /// The packs usable in the room the subscription opened on.
    ImagePacksView {
        subscription: SubscriptionId,
        packs: Vec<ImagePackView>,
        state: PacksStateView,
    },

    /// An incoming request arrives unsolicited. There is no other prompt.
    Verification {
        user_id: OwnedUserId,
        flow_id: String,
        state: VerificationView,
    },

    QrLogin {
        grant: bool,
        progress: QrLoginProgressView,
    },

    CallEncryptionKey {
        session: CallSessionId,
        identity: String,
        key_index: u8,
        key: String,
        own: bool,
        backend_id: Option<String>,
    },

    CallBackends {
        session: CallSessionId,
        revision: u64,
        publisher_id: String,
        backends: Vec<CallBackendView>,
    },

    CallSignalingError {
        session: CallSessionId,
        stage: CallSignalingStage,
        fatal: bool,
    },

    CallEnded {
        session: CallSessionId,
    },

    CallMembers {
        session: CallSessionId,
        members: Vec<CallMemberView>,
    },

    CallReaction {
        session: CallSessionId,
        identity: String,
        emoji: String,
        name: String,
        sound: Option<String>,
    },

    IncomingCall {
        room_id: OwnedRoomId,
        notification_event_id: String,
        system_call_uuid: String,
        sender: OwnedUserId,
        sender_name: Option<String>,
        room_name: Option<String>,
        ring: bool,
        has_video: bool,
        expires_at_ms: u64,
    },

    IncomingCallEnded {
        notification_event_id: String,
    },

    MediaProgress {
        source: String,
        current: u64,
        total: u64,
    },

    /// Never arrives on a homeserver with presence disabled.
    Presence {
        user_id: OwnedUserId,
        presence: PresenceView,
        status_message: Option<String>,
        last_active_ago: Option<u64>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum PresenceView {
    Online,
    Offline,
    Unavailable,
    Busy,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[sable_macros::wire]
pub struct PresenceOverrideView {
    pub state: Option<PresenceView>,
    pub status_message: Option<String>,
}

/// A missing or unknown value is `forbid`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum PresenceHintView {
    Suggest,
    Forbid,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum PresenceUserSharingView {
    Allow,
    Deny,
}

/// Without `m.presence.sharing` a supporting server shares with nobody.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct PresenceSharingView {
    pub hint_event_type: String,
    pub configured: bool,
    pub share_locally: bool,
    pub allowed_users: Vec<String>,
    pub denied_users: Vec<String>,
    pub allowed_rooms: Vec<String>,
    pub denied_servers: Vec<String>,
    pub prompted_users: Vec<String>,
    pub prompted_rooms: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[sable_macros::wire]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum PresenceSharingEdit {
    ShareLocally {
        enabled: bool,
    },
    /// `None` drops the user from the map.
    User {
        user_id: OwnedUserId,
        sharing: Option<PresenceUserSharingView>,
    },
    Room {
        room_id: OwnedRoomId,
        allowed: bool,
    },
    Server {
        server: OwnedServerName,
        denied: bool,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[sable_macros::wire]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum PresencePromptView {
    User { user_id: OwnedUserId },
    Room { room_id: OwnedRoomId },
}

/// Mirrors `eyeball_im::VectorDiff`, which is not `Type` and whose `Vector<T>`
/// has to flatten to a plain array on the wire.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum VectorDiff<T> {
    Append { values: Vec<T> },
    Clear,
    PushFront { value: T },
    PushBack { value: T },
    PopFront,
    PopBack,
    Insert { index: usize, value: T },
    Set { index: usize, value: T },
    Remove { index: usize },
    Truncate { length: usize },
    Reset { values: Vec<T> },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[sable_macros::wire]
pub struct SubscriptionId(pub u32);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[sable_macros::wire]
pub struct CallSessionId(pub u32);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum SearchCoverageState {
    Indexing,
    Complete,
    Partial,
    Stopped,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct SearchCoverageView {
    pub documents: usize,
    pub rooms_pending: usize,
    pub rooms_failed: usize,
    pub state: SearchCoverageState,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum SearchCrawlPhase {
    #[default]
    Starting,
    Crawling,
    Trickling,
    Yielding,
    Paused,
    BackingOff,
    Idle,
    BudgetSpent,
    IndexFull,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct SearchMetricsView {
    pub phase: SearchCrawlPhase,
    pub documents: usize,
    pub documents_loaded: usize,
    pub memory_bytes: u64,
    pub memory_budget: u64,
    pub disk_bytes: u64,
    pub disk_index_bytes: u64,
    pub disk_bookkeeping_bytes: u64,
    pub disk_budget: u64,
    pub rooms_joined: usize,
    pub rooms_indexed: usize,
    pub rooms_pending: usize,
    pub rooms_exhausted: usize,
    pub rooms_failed: usize,
    pub rooms_blind: usize,
    pub events_crawled: usize,
    pub event_budget: usize,
    pub batches: u64,
    pub pushbacks: u64,
    pub last_request_ms: Option<u64>,
    pub average_request_ms: Option<u64>,
    pub running_ms: Option<u64>,
    pub sharing: SearchSharingView,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[sable_macros::wire]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum RtcSignal {
    Open,
    Negotiate {
        description: sable_frostbite::Description,
    },
    Candidate {
        candidate: sable_frostbite::IceCandidate,
    },
    Close,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum RtcPurpose {
    SearchSharing,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct SearchSharingView {
    pub state: SearchPeerState,
    pub pause: Option<SearchPeerPause>,
    pub outcome: Option<SearchPeerOutcome>,
    pub peer: Option<SearchPeerDeviceView>,
    /// Rooms copied by the current or last receiving attempt.
    pub transferred_rooms: usize,
    /// Total rooms to transfer during the current or last receiving attempt.
    pub total_rooms: usize,
    pub last_copy: Option<SearchPeerCopyView>,
    pub automatic: bool,
    pub asked: usize,
    pub candidates: Vec<SearchPeerCandidateView>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum SearchPeerState {
    #[default]
    Off,
    Idle,
    Discovering,
    /// The device with the most history is busy with another copy.
    Waiting,
    Connecting,
    Receiving,
    Sending,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum SearchPeerPause {
    Offline,
    Metered,
    Background,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum SearchPeerOutcome {
    Completed,
    NoDevices,
    NoAnswer,
    NothingToCopy,
    Failed,
    Interrupted,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct SearchPeerDeviceView {
    pub device_id: String,
    pub name: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[sable_macros::wire]
pub struct SearchPeerCopyView {
    pub device_id: String,
    pub name: Option<String>,
    pub at_ms: u64,
    pub rooms: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct SearchPeerCandidateView {
    pub device_id: String,
    pub name: Option<String>,
    pub documents: u64,
    pub complete_rooms: u64,
    pub status: SearchPeerCandidateStatus,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum SearchPeerCandidateStatus {
    Waiting,
    Busy,
    Trying,
    Failed,
    Done,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct CallMemberView {
    pub user_id: OwnedUserId,
    pub device_id: String,
    pub identity: String,
    pub alternate_identity: Option<String>,
    pub backend_id: Option<String>,
    pub joined_ts: u64,
    pub screen_sharing: bool,
    pub deafened: bool,
    pub unverified_device: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum CallMode {
    Compatibility,
    #[serde(rename = "matrix_2")]
    Matrix2,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum CallModeReason {
    Requested,
    StickyOnly,
    StickyPeer,
    LegacyPeer,
    Fresh,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum CallIntent {
    Audio,
    Video,
}

#[derive(Debug, Clone, Copy, Serialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum CallSignalingStage {
    Membership,
    Sync,
    Provision,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct CallBackendView {
    pub id: String,
    pub url: String,
    pub jwt: String,
    pub identity: String,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct SearchHitView {
    pub room_id: OwnedRoomId,
    pub event_id: OwnedEventId,
    pub body: String,
    pub sender: OwnedUserId,
    pub origin_server_ts: u64,
    pub score: f64,
    /// Words of `body` to highlight.
    pub matched: Vec<String>,
    pub context_before: Vec<SearchContextView>,
    pub context_after: Vec<SearchContextView>,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct SearchContextView {
    pub event_id: OwnedEventId,
    pub body: String,
    pub sender: OwnedUserId,
    pub origin_server_ts: u64,
}

// Hand-narrowed, keeping the UI off the SDK's shapes.

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
// Independent room capabilities.
#[expect(
    clippy::struct_excessive_bools,
    reason = "wire type mirroring the protocol"
)]
pub struct RoomListItemView {
    pub room_id: OwnedRoomId,
    pub canonical_alias: Option<String>,
    pub name: Option<String>,
    pub topic: Option<String>,
    /// The topic's `text/html` representation, sanitised.
    pub topic_html: Option<String>,
    /// The topic as plain text, read from its HTML when it has one.
    pub topic_preview: Option<String>,
    pub avatar_url: Option<String>,
    /// The name, alias or id, or the nickname of a one-to-one room's other person.
    pub display_name: String,
    pub display_avatar_url: Option<String>,
    pub is_direct: bool,
    pub direct_targets: Vec<OwnedUserId>,
    pub join_rule: RoomJoinRuleView,
    /// Only the tags this client models; others are dropped.
    pub tags: Vec<RoomTag>,
    pub state: RoomStateView,
    /// `null` until the state event loads, which is not the same as `false`.
    pub encrypted: Option<bool>,
    pub is_tombstoned: bool,
    pub room_kind: Option<RoomKind>,
    /// Members in the room's call, oldest first and one entry per user however
    /// many devices they joined with.
    pub call_participants: Vec<OwnedUserId>,
    pub screen_sharers: Vec<OwnedUserId>,
    pub supports_knock: bool,
    pub supports_restricted: bool,
    pub supports_knock_restricted: bool,
    /// Already sorted by `order`, then the child event's age.
    pub space_children: Vec<SpaceChildEdge>,
    /// `false` for anything but a space.
    pub can_manage_children: bool,
    /// The network a bridge relays this room from, per its `m.bridge` state.
    pub bridge: Option<BridgeView>,
    /// The room's own MSC4278 level; `null` when the account's applies.
    pub media_previews: Option<MediaPreviewsView>,
    pub unread: u32,
    pub notifying: u32,
    pub highlight: u32,
    pub marked_unread: bool,
    pub notification: NotificationSettingsView,
    /// The counts above under the room's mode.
    pub counts: RoomUnreadView,
    pub latest_event: Option<LatestEventView>,
    /// The people a direct room of several shows in place of an avatar it does not have.
    pub group_members: Vec<GroupMemberView>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct GroupMemberView {
    pub user_id: OwnedUserId,
    pub name: Option<String>,
    pub avatar_url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct BridgeView {
    /// `protocol.displayname`, or `protocol.id` when the bridge gives no name.
    pub network: String,
    pub avatar_url: Option<String>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct RoomUnreadView {
    pub unread: u32,
    /// What the push rules notified on, which is what the inbox counts.
    pub notifying: u32,
    pub highlight: u32,
    /// Set by hand, so it survives a mute.
    pub marked: bool,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[sable_macros::wire]
#[serde(rename_all = "kebab-case")]
pub enum RoomSortView {
    #[default]
    Recent,
    UnreadFirst,
    NameAsc,
    NameDesc,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[sable_macros::wire]
#[serde(rename_all = "kebab-case")]
pub enum SpaceSortView {
    /// The order the space's admins set.
    #[default]
    Canonical,
    Recent,
    UnreadFirst,
    NameAsc,
    NameDesc,
}

impl SpaceSortView {
    pub(crate) const fn room_sort(self) -> Option<RoomSortView> {
        match self {
            Self::Canonical => None,
            Self::Recent => Some(RoomSortView::Recent),
            Self::UnreadFirst => Some(RoomSortView::UnreadFirst),
            Self::NameAsc => Some(RoomSortView::NameAsc),
            Self::NameDesc => Some(RoomSortView::NameDesc),
        }
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum BadgeModeView {
    #[default]
    All,
    Mentions,
    Quiet,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[sable_macros::wire]
#[serde(default)]
pub struct RoomListOptionsView {
    pub room_sort: RoomSortView,
    pub direct_sort: RoomSortView,
    pub space_sort: SpaceSortView,
    /// Replaces `space_sort` in the spaces it names.
    pub space_sorts: std::collections::HashMap<String, SpaceSortView>,
    pub ungrouped_favourites: Vec<String>,
    pub subspace_depth: u32,
    pub badge_default_direct: BadgeModeView,
    pub badge_default_group: BadgeModeView,
    /// A quiet space quiets everything under it.
    pub quiet_rooms: Vec<OwnedRoomId>,
    /// Shows the unread dot even where the default or a quiet space would hide it.
    pub shown_rooms: Vec<OwnedRoomId>,
}

impl Default for RoomListOptionsView {
    fn default() -> Self {
        Self {
            room_sort: RoomSortView::Recent,
            direct_sort: RoomSortView::Recent,
            space_sort: SpaceSortView::Canonical,
            space_sorts: std::collections::HashMap::new(),
            ungrouped_favourites: Vec::new(),
            subspace_depth: 3,
            badge_default_direct: BadgeModeView::All,
            badge_default_group: BadgeModeView::Mentions,
            quiet_rooms: Vec::new(),
            shown_rooms: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SpaceTreeNodeView {
    Room {
        room_id: OwnedRoomId,
        key: String,
        depth: u32,
    },
    Category {
        room_id: OwnedRoomId,
        key: String,
        depth: u32,
        children: Vec<SpaceTreeNodeView>,
    },
    Link {
        room_id: OwnedRoomId,
        key: String,
        depth: u32,
    },
}

/// `key` is `home`, `unspaced`, `direct` or a space's room id.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct RoomSectionView {
    pub key: String,
    /// Empty when the section does not group its favourites.
    pub favourites: Vec<OwnedRoomId>,
    /// For a space, only its own rooms.
    pub rooms: Vec<OwnedRoomId>,
    pub subspaces: Vec<SpaceTreeNodeView>,
    pub calendars: Vec<OwnedRoomId>,
    pub invites: Vec<OwnedRoomId>,
    pub unread: RoomUnreadView,
    pub unread_rooms: Vec<OwnedRoomId>,
    pub descendants: Vec<OwnedRoomId>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct RoomBadgeView {
    pub room_id: OwnedRoomId,
    pub counts: RoomUnreadView,
}

/// What changed in a section the page already has.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct RoomSectionChange {
    pub key: String,
    pub favourites: Vec<VectorDiff<OwnedRoomId>>,
    pub rooms: Vec<VectorDiff<OwnedRoomId>>,
    /// Whole when present.
    pub subspaces: Option<Vec<SpaceTreeNodeView>>,
    pub calendars: Vec<VectorDiff<OwnedRoomId>>,
    pub invites: Vec<VectorDiff<OwnedRoomId>>,
    pub unread: RoomUnreadView,
    pub unread_rooms: Vec<VectorDiff<OwnedRoomId>>,
    pub descendants: Vec<VectorDiff<OwnedRoomId>>,
}

/// `quiet_rooms` and `room_spaces` are whole when present.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct RoomSectionsUpdate {
    /// New sections.
    pub sections: Vec<RoomSectionView>,
    pub changed: Vec<RoomSectionChange>,
    pub removed: Vec<String>,
    /// Changed badges only, with every count at zero for a room that lost its badge.
    pub badges: Vec<RoomBadgeView>,
    pub quiet_rooms: Option<Vec<OwnedRoomId>>,
    pub app_badge: Option<u32>,
    pub room_spaces: Option<Vec<RoomSpacesView>>,
}

#[derive(Debug, Clone, Copy, Serialize)]
#[sable_macros::wire]
pub struct EncryptionStatusView {
    /// Whether *this* device is signed by our own identity.
    pub verification: VerificationStateView,
    pub recovery: RecoveryStateView,
    pub signing_keys: SigningKeysView,
    pub backup_unlocked: bool,
    /// The default secret storage key can also be unlocked with a passphrase.
    pub recovery_passphrase: bool,
    pub account_data_key: bool,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct KeyBackupStatusView {
    pub local_keys: u64,
    pub backed_up_keys: u64,
    pub cloud_keys: Option<u64>,
    pub can_restore: bool,
    pub download: Option<KeyBackupDownloadView>,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct KeyBackupDownloadView {
    pub account_id: String,
    pub request_id: String,
    pub state: KeyBackupDownloadState,
    pub total: Option<u64>,
    pub processed: u64,
    pub imported: u64,
    pub failed: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum KeyBackupDownloadState {
    Downloading,
    Importing,
    Complete,
    Failed,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct SealedAccountDataView {
    pub content: Option<serde_json::Value>,
    pub state: SealStateView,
    pub can_seal: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum SealStateView {
    Plain,
    Sealed,
    Locked,
}

/// Which private cross-signing keys this device holds.
#[derive(Debug, Clone, Copy, Default, Serialize)]
#[sable_macros::wire]
pub struct SigningKeysView {
    pub master: bool,
    pub self_signing: bool,
    pub user_signing: bool,
}

#[derive(Debug, Clone, Copy, Serialize)]
#[sable_macros::wire]
pub struct SignOutSafetyView {
    pub encryption: EncryptionStatusView,
    pub backup_enabled: bool,
    pub backup_uploaded: bool,
    pub has_encrypted_rooms: bool,
}

#[derive(Debug, Clone, Copy, Serialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum VerificationStateView {
    Unknown,
    Verified,
    Unverified,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
#[serde(tag = "step", rename_all = "snake_case")]
pub enum IdentityResetStep {
    Done { recovery_key: String },
    Password,
    Approve { url: String },
}

/// `incomplete` means secret storage exists but this device lacks secrets from
/// it, so recovery will fix decryption.
#[derive(Debug, Clone, Copy, Serialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum RecoveryStateView {
    Unknown,
    Enabled,
    Disabled,
    Incomplete,
}

/// The SDK splits this across a request and the SAS it becomes, with a state
/// enum each. The UI shows one dialog, so both flatten into this sequence.
#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
#[serde(tag = "phase", rename_all = "snake_case")]
pub enum VerificationView {
    /// Waiting for us to accept or decline.
    Requested {
        /// Another of our own sessions, which also unlocks our history.
        is_self: bool,
        /// The current session sent the request, so it waits for the other
        /// device instead of showing an accept action.
        initiated_by_us: bool,
    },
    /// Nothing to do but wait. The side that accepted drives the transition to
    /// SAS.
    Waiting,
    /// Both sides are ready and support codes. `qr` is ours to show, and
    /// `can_scan` says the other device shows one we can read.
    Choose {
        qr: Option<QrCodeView>,
        can_scan: bool,
        can_compare: bool,
    },
    /// The other device read our code and waits for us to say it shows success.
    Scanned,
    Reciprocated,
    /// `decimals` is the fallback when the other side refused emoji.
    Compare {
        emojis: Vec<EmojiView>,
        decimals: (u16, u16, u16),
    },
    /// We said they match, but the other side has not.
    Confirmed,
    Done,
    Cancelled {
        reason: String,
    },
    AcceptedElsewhere,
}

/// A square of `width` rows, `modules` holding `1` for a dark module.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct QrCodeView {
    pub width: u32,
    pub modules: String,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct EmojiView {
    pub symbol: String,
    /// English, from the spec's table.
    pub description: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
// Independent facts about one device.
#[expect(
    clippy::struct_excessive_bools,
    reason = "wire type mirroring the protocol"
)]
pub struct DeviceView {
    pub device_id: OwnedDeviceId,
    pub display_name: Option<String>,
    pub is_verified: bool,
    /// Signed by the account's own identity, whether or not this device trusts
    /// that identity yet. What a new device can be confirmed from.
    pub cross_signed: bool,
    /// The device has uploaded device keys, so it can be verified at all.
    pub has_keys: bool,
    /// The session this core is running in.
    pub is_own: bool,
    pub last_seen_ts: Option<u64>,
    pub last_seen_ip: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct UserSecurityView {
    pub verification: VerificationStateView,
    pub verification_violation: bool,
    pub devices: Vec<UserDeviceView>,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct UserDeviceView {
    pub device_id: OwnedDeviceId,
    pub display_name: Option<String>,
    pub verified: bool,
    pub cross_signed: bool,
    pub blocked: bool,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum JoinRuleView {
    Public,
    Invite,
    /// Anyone may ask. Someone who can invite approves.
    Knock,
    Restricted,
    KnockRestricted,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum RoomTag {
    Favourite,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum RoomStateView {
    Joined,
    Invited,
    Knocked,
    Left,
    Banned,
}

impl From<RoomState> for RoomStateView {
    fn from(value: RoomState) -> Self {
        match value {
            RoomState::Joined => Self::Joined,
            RoomState::Invited => Self::Invited,
            RoomState::Knocked => Self::Knocked,
            RoomState::Left => Self::Left,
            RoomState::Banned => Self::Banned,
        }
    }
}

/// A room as the server describes it to someone who may not be in it.
#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct RoomPreviewView {
    /// Resolved, since the preview may have been asked for by alias.
    pub room_id: OwnedRoomId,
    pub canonical_alias: Option<OwnedRoomAliasId>,
    pub name: Option<String>,
    pub topic: Option<String>,
    /// The topic's `text/html` representation, sanitised.
    pub topic_html: Option<String>,
    /// The topic as plain text, read from its HTML when it has one.
    pub topic_preview: Option<String>,
    pub avatar_url: Option<OwnedMxcUri>,
    pub room_kind: Option<RoomKind>,
    /// `null` when the server did not say.
    pub num_joined_members: Option<u32>,
    pub join_rule: RoomJoinRuleView,
    /// `null` when this account has no membership in the room.
    pub state: Option<RoomStateView>,
    pub via: RoomPreviewViaView,
    /// `null` when the source could not tell.
    pub encrypted: Option<bool>,
    pub room_version: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
#[sable_macros::wire]
pub enum RoomPreviewViaView {
    Client,
    Remote { server: OwnedServerName },
    Unknown,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct PublicRoomView {
    pub room_id: OwnedRoomId,
    pub canonical_alias: Option<String>,
    pub name: Option<String>,
    pub topic: Option<String>,
    pub avatar_url: Option<String>,
    pub room_kind: Option<RoomKind>,
    pub num_joined_members: u32,
    pub join_rule: RoomJoinRuleView,
}

/// One room in a space's hierarchy. The root space is included, so a caller can
/// walk the tree from it.
#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct SpaceHierarchyRoomView {
    pub room_id: OwnedRoomId,
    pub canonical_alias: Option<String>,
    pub name: Option<String>,
    pub topic: Option<String>,
    pub avatar_url: Option<String>,
    pub room_kind: Option<RoomKind>,
    pub num_joined_members: u32,
    pub join_rule: RoomJoinRuleView,
    /// The rooms a `restricted` or `knock_restricted` join rule admits members of.
    pub allowed_room_ids: Vec<OwnedRoomId>,
    pub guest_can_join: bool,
    /// This room's own `m.space.child` edges, already sorted. Empty unless it is
    /// a space.
    pub children: Vec<SpaceChildEdge>,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct SpaceParentView {
    pub room_id: OwnedRoomId,
    pub via: Vec<String>,
}

/// How a timeline row is drawn: a message carries a sender, a hover menu and
/// reactions; an event is a one-line notice; an annotation is a divider.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum TimelineRowKind {
    Message,
    Event,
    Annotation,
}

/// Which reader preference can hide a row; `always` rows are always shown.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum TimelineVisibility {
    Always,
    Membership,
    /// A membership event that changed nothing a reader would notice.
    MembershipOther,
    ProfileChange,
    Tombstone,
    /// Shown only with hidden events on.
    Hidden,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[sable_macros::wire]
pub struct TimelineItemView {
    /// Not an event id. Stable across a local echo becoming remote.
    pub id: String,
    pub row: TimelineRowKind,
    /// Content another room can receive as it is.
    pub forwardable: bool,
    /// Whether the event can be redacted at all; the room's power levels
    /// decide whether the reader may.
    pub redactable: bool,
    pub visibility: TimelineVisibility,
    /// Absent while the event is still a local echo.
    pub event_id: Option<OwnedEventId>,
    /// A local echo's only handle, since it has no event id yet.
    pub transaction_id: Option<String>,
    pub send_state: Option<SendStateView>,
    /// Dividers and markers have no sender.
    pub sender: Option<OwnedUserId>,
    pub sender_name: Option<String>,
    pub sender_avatar: Option<String>,
    pub timestamp: u64,
    pub content: TimelineItemContentView,
    pub in_reply_to: Option<ReplyView>,
    /// Set on the root and on every reply, so a UI with no thread view can hide
    /// the replies.
    pub thread_root: Option<OwnedEventId>,
    pub thread_summary: Option<ThreadSummaryView>,
    pub reactions: Vec<ReactionGroup>,
    pub is_own: bool,
    /// Already reduced by the SDK to one receipt per user.
    pub read_by: Vec<OwnedUserId>,
    /// Available receipt timestamps in milliseconds since the Unix epoch.
    pub read_timestamps: std::collections::BTreeMap<String, u64>,
    /// MSC4144. When set, this is the identity to show as the sender; `sender`
    /// stays the account that actually sent it and must remain reachable.
    pub per_message_profile: Option<PerMessageProfileView>,
    pub bundled_link_previews: Vec<UrlPreviewView>,
    #[cfg_attr(feature = "typegen", specta(optional))]
    pub link_previews_removed: Option<bool>,
    pub mention: MentionView,
    pub forwarded: Option<ForwardedView>,
    pub forum_title: Option<String>,
    pub shield: Option<MessageShieldView>,
    /// MSC4268: who sent the key bundle this message was decrypted with.
    pub shared_by: Option<SharedByView>,
    /// MSC4293: shown as deleted because its sender was banned or kicked with
    /// `redact_events`. The content is still held locally.
    pub redacted_on_ban: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct SharedByView {
    pub user_id: OwnedUserId,
    pub name: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct MessageShieldView {
    pub code: MessageShieldCode,
    pub critical: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum MessageShieldCode {
    AuthenticityNotGuaranteed,
    UnknownDevice,
    UnsignedDevice,
    UnverifiedIdentity,
    VerificationViolation,
    MismatchedSender,
    SentInClear,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct ForwardedView {
    pub timestamp: Option<u64>,
    pub room_id: Option<OwnedRoomId>,
    pub room_name: Option<String>,
    pub event_id: Option<OwnedEventId>,
    #[cfg_attr(feature = "typegen", specta(optional, type = Option<String>))]
    pub sender: Option<OwnedUserId>,
    #[cfg_attr(feature = "typegen", specta(optional))]
    pub content_valid: Option<bool>,
}

/// `Loud` covers `@room` and anything the push rules chose to highlight.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum MentionView {
    None,
    Silent,
    Loud,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum RoomAttachmentKind {
    Media,
    File,
    Link,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct RoomAttachmentView {
    pub event_id: OwnedEventId,
    pub gallery_index: Option<u32>,
    pub sender: OwnedUserId,
    pub timestamp: u64,
    pub content: RoomAttachmentContentView,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[sable_macros::wire]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum RoomAttachmentContentView {
    Image {
        filename: String,
        source: String,
        mime: Option<String>,
        width: Option<u64>,
        height: Option<u64>,
        blurhash: Option<String>,
        thumbnail: Option<String>,
        spoiler: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        alt: Option<String>,
    },
    Video {
        filename: String,
        source: String,
        mime: Option<String>,
        width: Option<u64>,
        height: Option<u64>,
        blurhash: Option<String>,
        thumbnail: Option<String>,
        spoiler: Option<String>,
    },
    File {
        filename: String,
        source: String,
        mime: Option<String>,
        size: Option<u64>,
    },
    Link {
        urls: Vec<String>,
        body: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[sable_macros::wire]
pub struct UrlPreviewView {
    pub url: String,
    pub title: Option<String>,
    pub description: Option<String>,
    pub site_name: Option<String>,
    pub image: Option<String>,
    pub image_mime: Option<String>,
    pub image_width: Option<u64>,
    pub image_height: Option<u64>,
    pub video: Option<UrlPreviewVideoView>,
    pub theme_color: Option<String>,
    pub card: Option<String>,
    pub author_name: Option<String>,
    #[serde(default)]
    pub post: Option<PostView>,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct LinkEmbedView {
    pub url: String,
    pub title: Option<String>,
    pub author: Option<String>,
    pub thumbnail: Option<String>,
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[sable_macros::wire]
pub struct DearrowOptionsView {
    /// What to show for a video without a thumbnail on `DeArrow`.
    pub fallback: DearrowFallbackView,
    pub frame: YoutubeFrameView,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum DearrowFallbackView {
    Original,
    YoutubeAutogen,
    Random,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum YoutubeFrameView {
    Start,
    Middle,
    End,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[sable_macros::wire]
pub struct PostView {
    pub url: Option<String>,
    pub author: PostAuthorView,
    pub text: Option<String>,
    /// The language code `text` was machine translated from.
    #[serde(default)]
    pub translated_from: Option<String>,
    pub created_at: Option<u64>,
    pub media: Vec<PostMediaView>,
    pub stats: Option<PostStatsView>,
    pub sensitivity: Option<PostSensitivityView>,
    pub sensitivity_reason: Option<String>,
    pub quote: Option<Box<PostView>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum PostSensitivityView {
    Graphic,
    Inappropriate,
    Spoiler,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[sable_macros::wire]
pub struct PostAuthorView {
    pub name: Option<String>,
    pub handle: Option<String>,
    pub avatar: Option<String>,
    pub url: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum PostMediaKindView {
    Image,
    Video,
    Gif,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[sable_macros::wire]
pub struct PostMediaView {
    pub kind: PostMediaKindView,
    /// `None` for a bundled video, which plays by fetching the link again.
    pub source: Option<String>,
    pub poster: Option<String>,
    pub mime: Option<String>,
    pub width: Option<u64>,
    pub height: Option<u64>,
    pub alt: Option<String>,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq)]
#[sable_macros::wire]
pub struct PostStatsView {
    pub replies: Option<u64>,
    pub reposts: Option<u64>,
    pub likes: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[sable_macros::wire]
pub struct UrlPreviewVideoView {
    pub source: String,
    pub mime: Option<String>,
    pub width: Option<u64>,
    pub height: Option<u64>,
    #[serde(default)]
    pub gif: bool,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct RoomStateEventView {
    pub state_key: String,
    pub content: serde_json::Value,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct RoomOpenView {
    pub permissions: RoomPermissionsView,
    pub power_levels: RoomPowerLevelsView,
    #[cfg_attr(feature = "typegen", specta(type = std::collections::BTreeMap<String, PowerLevelTagView>))]
    pub power_level_tags: PowerLevelTagsView,
    pub widgets: Vec<RoomStateEventView>,
    pub pinned_event_ids: Vec<OwnedEventId>,
    pub predecessor: Option<PredecessorRoomView>,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct RoomCosmeticsView {
    pub space_id: Option<OwnedRoomId>,
    pub users: Vec<SenderCosmeticsView>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct SenderCosmeticsView {
    pub user_id: OwnedUserId,
    pub color_on_light: Option<String>,
    pub color_on_dark: Option<String>,
    pub pronouns: Vec<PronounView>,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct PredecessorRoomView {
    pub room_id: OwnedRoomId,
    pub via: Vec<String>,
}

/// What this account may do in one room, resolved from `m.room.power_levels`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
// Independent capabilities.
#[expect(
    clippy::struct_excessive_bools,
    reason = "wire type mirroring the protocol"
)]
pub struct RoomPermissionsView {
    pub own_power_level: i64,
    pub can_post: bool,
    pub can_react: bool,
    /// Redacting your own event, which needs the level to send `m.room.redaction`.
    pub can_redact_own: bool,
    /// Redacting someone else's event.
    pub can_redact_others: bool,
    pub can_invite: bool,
    pub can_kick: bool,
    pub can_ban: bool,
    pub can_pin: bool,
    pub can_change_join_rule: bool,
    pub can_change_power_levels: bool,
    /// `m.space.child`. Meaningless outside a space.
    pub can_manage_children: bool,
}

/// A role name for a power level, from `in.cinny.room.power_level_tags`.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[sable_macros::wire]
pub struct PowerLevelTagView {
    pub name: String,
    pub color: Option<String>,
    /// A Unicode emoji or an `mxc://` URI.
    pub icon: Option<String>,
}

/// Keyed by the power level.
pub type PowerLevelTagsView = std::collections::BTreeMap<i64, PowerLevelTagView>;

#[derive(Debug, Clone, Copy, Serialize)]
#[sable_macros::wire]
pub struct CallCompatibilityView {
    pub sticky_events: bool,
    pub delayed_events: bool,
    pub rtc_transports: RtcTransportSource,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
#[expect(
    clippy::struct_excessive_bools,
    reason = "wire type mirroring the protocol"
)]
pub struct ServerSupportView {
    pub sliding_sync: bool,
    pub delayed_events: bool,
    pub sticky_events: bool,
    pub profile_propagation: bool,
    pub unredacted_events: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum RtcTransportSource {
    Endpoint,
    WellKnown,
    None,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct CallSupportView {
    pub has_focus: bool,
    pub can_join: bool,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct RoomVersionsView {
    pub default: String,
    pub available: Vec<RoomVersionView>,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct RoomVersionView {
    pub id: String,
    pub stable: bool,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[sable_macros::wire]
#[serde(default)]
pub struct AttachmentInfoView {
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub duration_ms: Option<u32>,
    pub animated: Option<bool>,
    pub blurhash: Option<String>,
    pub waveform: Option<Vec<f32>>,
    #[serde(default)]
    pub voice: bool,
    pub audio_metadata: Option<AudioMetadataView>,
    /// The sender's choice to play a video as a GIF. Unset, the core decides from the file.
    pub gif: Option<bool>,
}

/// MSC4144 per-message profile, letting one account send under several
/// identities. Read from the unstable `com.beeper.per_message_profile` key,
/// falling back to the stable `m.per_message_profile` once servers emit it.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[sable_macros::wire]
pub struct PerMessageProfileView {
    pub id: Option<String>,
    pub display_name: Option<String>,
    pub avatar_url: Option<String>,
    #[serde(default)]
    pub pronouns: Vec<PronounView>,
    /// Author-chosen, so it is arbitrary and not theme-aware. The UI has to
    /// hold it to a legibility floor against whatever surface is active.
    pub color_on_light: Option<String>,
    pub color_on_dark: Option<String>,
    /// The sender prefixed the body with the profile name for clients that
    /// cannot read the profile.
    #[serde(default)]
    pub has_fallback: bool,
    /// A (hopefully) short biography of this PMP (overrides extended profile)
    pub biography: Option<String>,
    /// A profile banner for this PMP (overrides extended profile)
    pub banner_url: Option<String>,
    /// Animal identity stuff (overrides extended profile)
    pub is_animal: Option<String>,
    pub has_animal: Option<String>,
    pub animal_need: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[sable_macros::wire]
pub struct PersonaView {
    pub id: String,
    pub display_name: String,
    pub avatar_url: Option<String>,
    #[serde(default)]
    pub pronouns: Vec<PronounView>,
    pub color_on_light: Option<String>,
    pub color_on_dark: Option<String>,
    #[serde(default)]
    pub triggers: Vec<PersonaTriggerView>,
    pub pluralkit: Option<PluralkitImportView>,
    pub last_used: Option<u64>,
    pub alternate_avatars: Option<Vec<PersonaAlternateAvatarView>>,
    pub biography: Option<String>,
    pub banner_url: Option<String>,
    pub is_animal: Option<String>,
    pub has_animal: Option<String>,
    pub animal_need: Option<String>,
    pub sort_flags: Option<PersonaSortFlagsView>,
}

/// Left as a struct so we can add more things, eg tags in the future.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[sable_macros::wire]
pub struct PersonaSortFlagsView {
    pub hidden: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[sable_macros::wire]
pub struct PersonaAlternateAvatarView {
    pub id: String,
    pub avatar_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[sable_macros::wire]
pub struct PersonaTriggerView {
    pub prefix: Option<String>,
    pub suffix: Option<String>,
    #[serde(default)]
    pub keep_trigger: bool,
    pub alternate_avatar_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[sable_macros::wire]
pub struct PluralkitImportView {
    pub id: String,
    pub uuid: Option<String>,
    pub avatar_url: Option<String>,
    pub description: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[sable_macros::wire]
pub struct PersonaSelectionView {
    pub persona_id: String,
    pub alternate_avatar_id: Option<String>,
    pub valid_until: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct PersonaCatalogView {
    pub personas: Vec<PersonaView>,
    pub account: Option<PersonaSelectionView>,
    pub rooms: std::collections::BTreeMap<String, PersonaSelectionView>,
    pub account_rooms: Vec<String>,
    pub disabled_rooms: Vec<String>,
}

/// The SDK loads the body lazily, so it is absent for an event we have never
/// seen until `FetchEventDetails` fills it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct ReplyView {
    pub event_id: OwnedEventId,
    pub sender: Option<OwnedUserId>,
    pub sender_mentioned: bool,
    pub sender_name: Option<String>,
    pub body: Option<String>,
    /// Set instead of `body` when the replied-to event has none to show.
    pub fallback: Option<ReplyFallbackView>,
    pub emotes: Vec<PreviewEmote>,
}

/// What the homeserver still holds of a redacted event (MSC2815).
#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum UnredactedEventView {
    Content {
        #[cfg_attr(feature = "typegen", specta(type = TimelineItemContentView))]
        content: Box<TimelineItemContentView>,
    },
    /// Encrypted, and this device has no key for it.
    Undecryptable,
    /// Erased from the server's database. `content_keep_ms` is how long that
    /// server keeps redacted content, when it says.
    Deleted { content_keep_ms: Option<u64> },
    /// The server only ever saw the event already redacted.
    NotReceived,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct EditVersionView {
    pub event_id: String,
    pub timestamp: u64,
    pub body: String,
    pub html: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct ThreadReplyView {
    pub event_id: String,
    pub sender: String,
    pub timestamp: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum ThreadPreviewsView {
    None,
    /// Only the latest replies whose text the thread's summary lacks.
    Missing,
    All,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct ThreadUnreadView {
    pub root_id: OwnedEventId,
    /// The account never read the thread.
    pub fresh: bool,
    /// Zero while the number is not known.
    pub replies: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct ThreadReceiptView {
    pub root_id: String,
    pub unread: bool,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct ThreadsStatusView {
    /// A page the reader waits for, not a refresh of the listed threads.
    pub loading: bool,
    pub failed: bool,
    pub has_more: bool,
}

/// `unread` and `receipts` are whole when present.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[sable_macros::wire]
pub struct ThreadsChange {
    /// The thread with the latest activity comes first.
    pub roots: Vec<VectorDiff<TimelineItemView>>,
    pub latest: Vec<VectorDiff<TimelineItemView>>,
    pub unread: Option<Vec<ThreadUnreadView>>,
    /// What the receipts alone say, for the threads that have one.
    pub receipts: Option<Vec<ThreadReceiptView>>,
    pub status: ThreadsStatusView,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[sable_macros::wire]
pub struct ThreadSummaryView {
    /// Excludes the root, so zero if every reply was redacted.
    pub num_replies: u32,
    /// The latest reply's id, so the UI can strip its per-message-profile
    /// fallback like a reply preview. Absent for a local echo or an unloaded
    /// event.
    pub latest_event_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "typegen", specta(optional, type = Option<specta_typescript::Number>))]
    pub latest_timestamp: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "typegen", specta(optional))]
    pub latest_sender: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "typegen", specta(optional))]
    pub current_user_participated: Option<bool>,
    pub latest_body: Option<String>,
    /// What the latest reply was when it has no body to show.
    pub latest_fallback: Option<ReplyFallbackView>,
    pub latest_emotes: Vec<PreviewEmote>,
}

/// Without this a failed send renders as an ordinary message.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[sable_macros::wire]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum SendStateView {
    Sending {
        /// Media uploads only.
        progress: Option<UploadProgressView>,
    },
    Failed {
        error: String,
        /// A recoverable failure resumes by itself. An unrecoverable one is
        /// parked until `RetrySend` or `CancelSend`, so only it needs a prompt.
        recoverable: bool,
        blocked: Option<SendBlockView>,
    },
    /// Accepted, still waiting to arrive through sync.
    Sent,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
#[serde(tag = "stage", rename_all = "snake_case")]
pub enum QrLoginProgressView {
    Starting,
    ShowCode { code: QrCodeView },
    EnterCheckCode,
    ShowCheckCode { check_code: u8 },
    WaitingForToken { user_code: String },
    WaitingForAuth { verification_uri: String },
    SyncingSecrets,
    Done,
    SignedIn { user_id: String },
    Failed { reason: QrLoginFailureView },
}

impl QrLoginProgressView {
    #[must_use]
    pub const fn stage(&self) -> &'static str {
        match self {
            Self::Starting => "starting",
            Self::ShowCode { .. } => "show_code",
            Self::EnterCheckCode => "enter_check_code",
            Self::ShowCheckCode { .. } => "show_check_code",
            Self::WaitingForToken { .. } => "waiting_for_token",
            Self::WaitingForAuth { .. } => "waiting_for_auth",
            Self::SyncingSecrets => "syncing_secrets",
            Self::Done => "done",
            Self::SignedIn { .. } => "signed_in",
            Self::Failed { .. } => "failed",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum QrLoginFailureView {
    Unsupported,
    Expired,
    CheckCode,
    Declined,
    NoRecovery,
    DeviceInUse,
    Other,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SendBlockView {
    IdentityChanged { user_ids: Vec<String> },
    VerifyThisDevice,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[sable_macros::wire]
pub struct UploadProgressView {
    pub index: u64,
    pub current: usize,
    pub total: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[sable_macros::wire]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum TimelineItemContentView {
    Message {
        /// Plain text, for previews and notifications.
        body: String,
        /// Sanitised display HTML, safe to inject as-is.
        html: String,
        /// An emote reads as an action by the sender rather than speech.
        msgtype: MessageKind,
        edited: bool,
        /// Drawn larger, 1 to 4, when the message is nothing but emoji or
        /// inline emotes.
        #[cfg_attr(feature = "typegen", specta(optional))]
        jumbo: Option<u8>,
    },
    Image {
        filename: String,
        caption: Option<String>,
        /// Sanitised display HTML for a formatted caption, when present.
        html: Option<String>,
        edited: bool,
        source: String,
        external_url: Option<String>,
        mime: Option<String>,
        width: Option<u64>,
        height: Option<u64>,
        size: Option<u64>,
        blurhash: Option<String>,
        thumbnail: Option<String>,
        spoiler: Option<String>,
        alt: Option<String>,
        #[cfg_attr(feature = "typegen", specta(optional))]
        animated: Option<bool>,
    },
    Video {
        filename: String,
        caption: Option<String>,
        /// Sanitised display HTML for a formatted caption, when present.
        html: Option<String>,
        edited: bool,
        source: String,
        external_url: Option<String>,
        mime: Option<String>,
        width: Option<u64>,
        height: Option<u64>,
        blurhash: Option<String>,
        thumbnail: Option<String>,
        spoiler: Option<String>,
        playback: Option<VideoPlaybackView>,
    },
    Audio {
        filename: String,
        caption: Option<String>,
        /// Sanitised display HTML for a formatted caption, when present.
        html: Option<String>,
        edited: bool,
        source: String,
        external_url: Option<String>,
        mime: Option<String>,
        duration_ms: Option<u64>,
        waveform: Option<Vec<f32>>,
        voice: bool,
        metadata: Option<AudioMetadataView>,
    },
    File {
        filename: String,
        caption: Option<String>,
        /// Sanitised display HTML for a formatted caption, when present.
        html: Option<String>,
        edited: bool,
        source: String,
        external_url: Option<String>,
        mime: Option<String>,
        size: Option<u64>,
    },
    Sticker {
        body: String,
        source: String,
        mime: Option<String>,
        width: Option<u64>,
        height: Option<u64>,
    },
    /// The coordinates are absent for a `geo:` URI we cannot read; `geo_uri` is
    /// passed through as sent either way.
    Location {
        body: String,
        geo_uri: String,
        latitude: Option<f64>,
        longitude: Option<f64>,
    },
    LiveLocation {
        body: String,
        latitude: Option<f64>,
        longitude: Option<f64>,
        live: bool,
        expires_at: u64,
        updated_at: Option<u64>,
    },
    CallInvite,
    VerificationRequest,
    /// The `im.fluffychat.cute_event` msgtype, such as a hug or a wave.
    Cute {
        cute_type: Option<String>,
        body: String,
    },
    Malformed {
        event_type: String,
    },
    /// MSC4274.
    Gallery {
        /// The caption shared by the whole set.
        body: String,
        /// Sanitised display HTML, safe to inject as-is.
        html: String,
        items: Vec<GalleryItemView>,
    },
    /// MSC3381, with the responses and the end event already folded in.
    Poll {
        poll: PollView,
    },
    Redacted {
        reason: Option<String>,
        #[cfg_attr(feature = "typegen", specta(optional))]
        redacted_by: Option<String>,
        #[cfg_attr(feature = "typegen", specta(optional))]
        redaction_id: Option<String>,
        /// Stripped by a server with no redaction event behind it, as servers
        /// do with history the room hides from before you joined.
        pruned: bool,
    },
    UnableToDecrypt {
        reason: UtdCauseView,
        session_id: Option<String>,
    },
    Membership {
        user_id: OwnedUserId,
        change: MembershipChangeView,
        /// The member's name at the time, so the copy does not have to fall
        /// back to a raw user id.
        display_name: Option<String>,
        reason: Option<String>,
        /// MSC4293: a ban or leave that asks for the member's events to be removed, which
        /// counts when someone else sent it. Only the core reads it, to decide which rows it
        /// shows as deleted.
        #[serde(skip)]
        #[cfg_attr(feature = "typegen", specta(skip))]
        removes_events: bool,
    },
    /// A display name or avatar change on an already-joined member. Separate
    /// from `Membership` because clients hide these by default.
    ProfileChange {
        user_id: OwnedUserId,
        display_name: Option<DisplayNameChangeView>,
        /// `new` is `None` when the member cleared their avatar rather than
        /// replacing it, which is a different sentence.
        avatar: Option<AvatarChangeView>,
    },
    /// Any other state event. Reported rather than dropped so the UI can decide
    /// what to render and what to keep behind a "show hidden events" setting.
    StateEvent {
        /// e.g. `m.room.topic`.
        event_type: String,
        state_key: String,
        /// Raw content, for the developer-only peek. Absent if the event's
        /// JSON is no longer around.
        #[cfg_attr(feature = "typegen", specta(type = specta_typescript::Unknown))]
        content: Option<serde_json::Value>,
        #[cfg_attr(feature = "typegen", specta(type = specta_typescript::Unknown))]
        prev_content: Option<serde_json::Value>,
        /// `None` leaves the UI with only `event_type` to show.
        change: Option<StateChangeView>,
    },
    /// A message-like event the SDK has no item for. Only ever reaches the UI
    /// when the timeline was built with hidden events on; the default filter
    /// drops these.
    HiddenEvent {
        /// e.g. `m.key.verification.start`.
        event_type: String,
        /// Raw content, for the developer-only peek. Absent if the event's
        /// JSON is no longer around.
        #[cfg_attr(feature = "typegen", specta(type = specta_typescript::Unknown))]
        content: Option<serde_json::Value>,
        redacts: Option<OwnedEventId>,
    },
    DateDivider {
        timestamp: u64,
    },
    ReadMarker,
    TimelineStart,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[sable_macros::wire]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum StateChangeView {
    RoomName {
        name: Option<String>,
        previous: Option<String>,
    },
    RoomTopic {
        topic: Option<String>,
    },
    RoomAvatar {
        removed: bool,
    },
    PinnedEvents {
        added: Vec<OwnedEventId>,
        removed: Vec<OwnedEventId>,
        total: u32,
    },
    /// MSC3401. An update that neither joins nor leaves carries no change.
    CallMembership {
        joined: bool,
    },
    RoomRules {
        removed: bool,
    },
    GuestAccess {
        allowed: bool,
    },
    JoinRule {
        rule: RoomJoinRuleView,
    },
    HistoryVisibility {
        visibility: HistoryVisibilityView,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[sable_macros::wire]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum GalleryItemView {
    Image {
        filename: String,
        caption: Option<String>,
        source: String,
        mime: Option<String>,
        width: Option<u64>,
        height: Option<u64>,
        size: Option<u64>,
        blurhash: Option<String>,
        thumbnail: Option<String>,
        spoiler: Option<String>,
        alt: Option<String>,
    },
    Video {
        filename: String,
        caption: Option<String>,
        source: String,
        mime: Option<String>,
        width: Option<u64>,
        height: Option<u64>,
        blurhash: Option<String>,
        thumbnail: Option<String>,
        spoiler: Option<String>,
    },
    Audio {
        filename: String,
        caption: Option<String>,
        source: String,
        mime: Option<String>,
        duration_ms: Option<u64>,
        waveform: Option<Vec<f32>>,
    },
    File {
        filename: String,
        caption: Option<String>,
        source: String,
        mime: Option<String>,
        size: Option<u64>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum UtdCauseView {
    Unknown,
    SentBeforeWeJoined,
    VerificationViolation,
    UnsignedDevice,
    UnknownDevice,
    HistoricalMessageBackupDisabled,
    HistoricalMessageDeviceUnverified,
    WithheldForUnverifiedOrInsecureDevice,
    WithheldBySender,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct UserDirectoryEntryView {
    pub user_id: String,
    pub display_name: Option<String>,
    pub avatar_url: Option<String>,
    /// For widgets and anything else that leaves this device.
    pub real_name: Option<String>,
    pub real_avatar_url: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct TurnServerView {
    pub username: String,
    pub password: String,
    pub uris: Vec<String>,
    pub ttl_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct RelationsView {
    pub chunk: Vec<serde_json::Value>,
    pub next_batch: Option<String>,
    pub prev_batch: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct TermsPolicyView {
    pub url: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct OpenIdTokenView {
    pub access_token: String,
    pub token_type: String,
    pub matrix_server_name: String,
    pub expires_in_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct ScheduledMessageView {
    pub delay_id: String,
    pub room_id: OwnedRoomId,
    pub body: String,
    pub formatted: Option<String>,
    pub delay_ms: u64,
    pub delivery_ts: Option<u64>,
    pub in_reply_to: Option<OwnedEventId>,
    pub silent_reply: bool,
    pub thread_root: Option<OwnedEventId>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[sable_macros::wire]
pub struct PollView {
    pub question: String,
    pub answers: Vec<PollAnswerView>,
    pub max_selections: u32,
    /// Every answer's `votes` stays absent until `ended_at` is set.
    pub undisclosed: bool,
    /// Votes cast after this are not counted.
    pub ended_at: Option<u64>,
    pub edited: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[sable_macros::wire]
pub struct PollAnswerView {
    pub voters: Option<Vec<OwnedUserId>>,
    pub id: String,
    pub text: String,
    /// Absent while an undisclosed poll is still open.
    pub votes: Option<u32>,
    pub selected: bool,
}

/// The SDK's `MembershipChange`, narrowed to the transitions worth wording.
/// Anything unrecognised collapses to `Other`, which the UI hides.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum MembershipChangeView {
    Joined,
    Left,
    Banned,
    Unbanned,
    Kicked,
    Invited,
    KickedAndBanned,
    InvitationAccepted,
    InvitationRejected,
    InvitationRevoked,
    Knocked,
    KnockAccepted,
    KnockRetracted,
    KnockDenied,
    Other,
}

/// `None` on either side means the name was unset, which reads differently from
/// a rename.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[sable_macros::wire]
pub struct DisplayNameChangeView {
    pub old: Option<String>,
    pub new: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[sable_macros::wire]
pub struct AvatarChangeView {
    pub old: Option<String>,
    pub new: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[sable_macros::wire]
pub struct ReactionGroup {
    pub key: String,
    pub senders: Vec<OwnedUserId>,
}

#[derive(Debug, Clone, Deserialize)]
#[sable_macros::wire]
pub struct WebPushKeys {
    pub endpoint: String,
    pub p256dh: String,
    pub auth: String,
}

/// Read raw: ruma's `Pusher` carries neither a custom kind nor `activated`.
#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct RegisteredPusherView {
    pub pushkey: String,
    pub app_id: String,
    /// `http`, `email`, the web push kind, or a server-defined kind.
    pub kind: Option<String>,
    pub device_display_name: Option<String>,
    /// Some pusher kinds validate through a handshake; absent elsewhere.
    pub activated: Option<bool>,
    pub gateway: Option<String>,
    pub endpoint: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum DehydratedDeviceView {
    Unsupported,
    Disabled,
    Active,
    NeedsRecoveryKey,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum ShareHistoryView {
    Shared,
    Unencrypted,
    NoCrossSigning,
    HistoryNotShared,
    NotInvited,
    NoVerifiedDevices,
    NothingToShare,
}

/// What became of the room's past messages when an invite went out.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum InviteHistoryView {
    Shared,
    NotShared,
    Failed,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum DiagnosticPushView {
    NoPusher,
    NoGateway,
    Refused,
    Rejected,
    Unforwarded,
    Sent {
        event_id: String,
        accepted: Option<bool>,
    },
}

#[derive(Debug, Clone, Copy, Serialize)]
#[sable_macros::wire]
pub struct DefaultNotificationModesView {
    pub direct: NotificationModeView,
    pub group: NotificationModeView,
    /// The server has the MSC4563 rule.
    pub direct_rule: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum MentionNotificationModeView {
    Off,
    Notify,
    Loud,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum MentionRuleView {
    Room,
    User,
    DisplayName,
    Username,
}

#[derive(Debug, Clone, Copy, Serialize)]
#[sable_macros::wire]
pub struct MentionNotificationsView {
    pub room: Option<MentionNotificationModeView>,
    pub user: Option<MentionNotificationModeView>,
    pub display_name: Option<MentionNotificationModeView>,
    pub username: Option<MentionNotificationModeView>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum EventNotificationView {
    Membership,
    Reactions,
    Edits,
    Notices,
    Invites,
    Calls,
    RtcUser,
    RtcRoom,
}

#[derive(Debug, Clone, Copy, Serialize)]
#[sable_macros::wire]
pub struct EventNotificationsView {
    pub membership: Option<bool>,
    pub reactions: Option<bool>,
    pub edits: Option<bool>,
    pub notices: Option<bool>,
    pub invites: Option<bool>,
    pub calls: Option<bool>,
    pub rtc_user: Option<bool>,
    pub rtc_room: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct KeywordNotificationView {
    pub keyword: String,
    pub mode: MentionNotificationModeView,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct NotificationSettingsView {
    /// The room's own rule. `null` means it follows `default`.
    pub room: Option<NotificationModeView>,
    pub default: NotificationModeView,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct NotificationView {
    pub user_id: OwnedUserId,
    pub room_id: OwnedRoomId,
    pub event_id: Option<OwnedEventId>,
    pub room_name: String,
    pub room_avatar_url: Option<String>,
    pub is_direct: bool,
    pub encrypted: bool,
    pub sender: OwnedUserId,
    pub sender_name: Option<String>,
    pub sender_avatar_url: Option<String>,
    pub body: String,
    pub emotes: Vec<PreviewEmote>,
    pub mention: bool,
    pub noisy: Option<bool>,
}

impl NotificationView {
    #[must_use]
    pub const fn wants_banner(&self) -> bool {
        self.event_id.is_some() && (self.mention || self.is_direct)
    }
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct PushEventView {
    #[serde(rename = "type")]
    pub event_type: String,
    pub content: serde_json::Value,
    pub sender: String,
    pub sender_display_name: Option<String>,
    pub sender_avatar_url: Option<String>,
    pub room_name: String,
    pub room_avatar_url: Option<String>,
    pub encrypted: bool,
    pub noisy: bool,
    pub mention: bool,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum PushFetchView {
    Event { event: Box<PushEventView> },
    Discard,
    Unavailable,
}

/// Structured, so arranging and localising the preview stays with the UI.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct LatestEventView {
    pub sender: Option<OwnedUserId>,
    /// Sent by this account, including a local echo.
    pub own: bool,
    /// Only in a room with more than two people, and never for `own`. A
    /// per-message profile name wins over the member's.
    pub sender_label: Option<String>,
    pub kind: LatestEventKind,
    /// Plain text: a list row must not run untrusted HTML. For a non-text
    /// `kind` this is the caption or poll question, empty when there is none.
    pub body: String,
    pub emotes: Vec<PreviewEmote>,
    pub timestamp: Option<u64>,
    pub sending: bool,
    pub event_id: Option<OwnedEventId>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum LatestEventKind {
    Text,
    Image,
    Video,
    Audio,
    Voice,
    File,
    Sticker,
    Location,
    Poll,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct MemberView {
    pub user_id: OwnedUserId,
    pub display_name: Option<String>,
    pub avatar_url: Option<String>,
    /// For mentions and anything else that leaves this device.
    pub real_name: Option<String>,
    pub real_avatar_url: Option<String>,
    pub power_level: i64,
    pub membership: MembershipView,
    pub member_ts: Option<u64>,
    pub kicked: bool,
    pub service: bool,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum MemberListChange {
    Upsert {
        member: MemberView,
    },
    /// The core reloaded the whole list.
    Reset {
        members: Vec<MemberView>,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct JoinRequestRoomView {
    pub room_id: OwnedRoomId,
    pub members: Vec<MemberView>,
    pub permissions: RoomPermissionsView,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct JoinRequestsView {
    /// Only the rooms with requests this account may answer.
    pub rooms: Vec<JoinRequestRoomView>,
    /// Some room could not be read, so `rooms` may lack requests.
    pub failed: bool,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum MembershipView {
    Join,
    Invite,
    Knock,
    Leave,
    Ban,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum PacksStateView {
    /// Only what was stored, the server has yet to answer.
    Stored,
    Loaded,
    /// The server did not answer for every room.
    Incomplete,
    Failed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct ImagePackView {
    /// The state key for a room pack, empty for the account's own pack. Unique
    /// only together with `room_id`.
    pub id: String,
    pub origin: ImagePackOriginView,
    pub room_id: Option<String>,
    pub name: Option<String>,
    pub avatar_url: Option<String>,
    pub declared_name: Option<String>,
    pub declared_avatar_url: Option<String>,
    pub attribution: Option<String>,
    pub usage: Vec<ImageUsageView>,
    pub images: Vec<PackImageView>,
    pub stable_event: bool,
    pub legacy_event: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum ImagePackOriginView {
    Account,
    Room,
    Global,
    Space,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[sable_macros::wire]
pub struct ReactionShortcodeView {
    pub key: String,
    pub shortcode: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[sable_macros::wire]
pub struct ImageSourcePackReferenceView {
    pub url: String,
    pub source: ImageSourcePackView,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct ProfileView {
    pub user_id: OwnedUserId,
    pub display_name: Option<String>,
    pub avatar_url: Option<String>,
    pub real_name: Option<String>,
    pub real_avatar_url: Option<String>,
    /// Sanitised display HTML, safe to inject as-is.
    pub bio: Option<String>,
    pub hero_color: Option<String>,
    /// Whether the writer meant the hero colour to be read as a light or a dark
    /// surface. Absent means the UI has to decide for itself.
    pub hero_brightness: Option<BrightnessView>,
    pub banner_url: Option<String>,
    pub status: Option<StatusView>,
    pub pronouns: Vec<PronounView>,
    /// IANA zone name; the UI turns it into the member's local time.
    pub timezone: Option<String>,
    /// Already resolved against the deprecated per-theme fields, so the UI only
    /// has to pick by the theme it is rendering.
    pub name_color_light: Option<String>,
    pub name_color_dark: Option<String>,
    pub animal: Option<AnimalIdentityView>,
    /// Extended fields this client has no rendering for, kept so a profile that
    /// another client wrote is still readable here.
    pub extra: Vec<ProfileFieldView>,
    pub supporter_awards: Option<String>,
    pub legacy_fields: Vec<String>,
}

#[derive(Debug, Clone, Copy, Serialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum BrightnessView {
    Light,
    Dark,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct MutualRoomView {
    pub room_id: OwnedRoomId,
    pub name: Option<String>,
    pub is_space: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct InviteTriageView {
    pub room_id: OwnedRoomId,
    pub inviter: Option<OwnedUserId>,
    pub reason: Option<String>,
    pub shares_room: bool,
    pub inviter_banned: bool,
}

/// MSC4426 status. The emoji is optional here even though the MSC requires
/// it, because the older single-string status fields carry no emoji.
#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct StatusView {
    pub text: String,
    pub emoji: Option<String>,
}

/// One `JSCalendar` event from a `chat.commet.calendar_events` room event.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[sable_macros::wire]
pub struct CalendarEntryView {
    pub event_id: String,
    pub sender: String,
    pub timestamp: u64,
    pub event: serde_json::Value,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[sable_macros::wire]
pub struct CalendarView {
    pub entries: Vec<CalendarEntryView>,
    pub rsvps: Vec<CalendarRsvpView>,
}

/// Bridge hints from a video's `info`: the `fi.mau.*` flags mautrix sets on gifs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[sable_macros::wire]
#[expect(
    clippy::struct_excessive_bools,
    reason = "wire type mirroring the protocol"
)]
pub struct VideoPlaybackView {
    pub gif: bool,
    pub autoplay: bool,
    pub looping: bool,
    pub hide_controls: bool,
    pub no_audio: bool,
}

/// MSC4549 track details from an `m.audio` event's `info`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[sable_macros::wire]
pub struct AudioMetadataView {
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub cover_art_blurhash: Option<String>,
}

/// One device sharing its position. Times are milliseconds since the Unix epoch.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[sable_macros::wire]
pub struct LiveLocationView {
    pub user_id: OwnedUserId,
    pub device_id: String,
    pub latitude: f64,
    pub longitude: f64,
    /// The radius in metres the device is within.
    pub accuracy: Option<f64>,
    pub started_at: u64,
    pub ends_at: u64,
    /// When the position was measured.
    pub updated_at: u64,
    pub this_device: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct PinReadStateView {
    pub pinned_ids: Vec<OwnedEventId>,
    pub unread: u32,
    /// Pins added since this account last looked.
    pub fresh_ids: Vec<OwnedEventId>,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum PinnedViewChange {
    /// The pinned list or the read state changed. Items of pins no longer listed are dropped.
    Pins { pins: PinReadStateView },
    /// `settled` lists every id asked for, including those no item could be found for.
    Resolved {
        items: Vec<TimelineItemView>,
        settled: Vec<OwnedEventId>,
    },
}

/// MSC4529 keeps three states apart: no override, an override that removes
/// the value, and an override that replaces it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum OverrideTextView {
    Unset,
    Cleared,
    Set { value: String },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum OverrideColorView {
    Unset,
    Cleared,
    Set {
        light: Option<String>,
        dark: Option<String>,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct ProfileOverrideView {
    pub user_id: OwnedUserId,
    pub display_name: OverrideTextView,
    /// An `mxc://` URI, or an encrypted file's JSON that `fetch_media` opens.
    pub avatar: OverrideTextView,
    pub color: OverrideColorView,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct ProfileOverridesView {
    pub overrides: Vec<ProfileOverrideView>,
    pub protection: SealStateView,
    pub can_seal: bool,
}

/// MSC4278. `None` means the event does not say.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[sable_macros::wire]
pub struct MediaPreviewConfigView {
    pub media_previews: Option<MediaPreviewsView>,
    pub invite_avatars: Option<InviteAvatarsView>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum MediaPreviewsView {
    On,
    /// Only in rooms that are not public.
    Private,
    Off,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum InviteAvatarsView {
    On,
    Off,
}

/// What the pack editor holds; the core turns it into MSC2545 content.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[sable_macros::wire]
pub struct PackDraftView {
    pub name: String,
    pub avatar_url: Option<String>,
    pub attribution: String,
    pub usage: Vec<ImageUsageView>,
    pub images: Vec<PackImageDraftView>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[sable_macros::wire]
pub struct PackImageDraftView {
    pub shortcode: String,
    pub url: String,
    pub body: Option<String>,
    pub usage: Vec<ImageUsageView>,
    pub info: Option<PackImageInfoView>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[sable_macros::wire]
pub struct PackAddressView {
    pub room_id: OwnedRoomId,
    pub state_key: String,
}

/// A term the room explains on hover. An uncased term matches any casing.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[sable_macros::wire]
pub struct AbbreviationView {
    pub term: String,
    pub definition: String,
    #[serde(default)]
    pub cased: bool,
    #[serde(default)]
    pub link: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct RoomRulesView {
    /// The room whose rules these are, which differs from the room asked
    /// about when it delegates. Acceptance is recorded there.
    pub source_room_id: OwnedRoomId,
    pub html: String,
    pub version: i64,
    pub require_acceptance: bool,
    pub accepted: bool,
    pub updated_at: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct RoomRulesSettingsView {
    pub html: String,
    pub require_acceptance: bool,
    pub delegate_to: Option<OwnedRoomId>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum HistoryVisibilityView {
    Shared,
    Invited,
    Joined,
    WorldReadable,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct MemberLookView {
    pub display_name: Option<String>,
    pub avatar_url: Option<String>,
    pub color_on_light: Option<String>,
    pub color_on_dark: Option<String>,
    pub pronouns: Vec<PronounView>,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct AnimalIdentityView {
    pub is_animal: Option<String>,
    pub has_animal: Option<String>,
    pub animal_need: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct ProfileFieldView {
    pub key: String,
    pub value: String,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
// Independent server capabilities.
#[expect(
    clippy::struct_excessive_bools,
    reason = "wire type mirroring the protocol"
)]
pub struct LoginFlowsView {
    pub password: bool,
    pub oidc: bool,
    pub oidc_registration: bool,
    pub qr_login: bool,
    pub sso: bool,
    pub oauth_aware_preferred: bool,
    pub sso_identity_providers: Vec<SsoIdentityProviderView>,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct RegistrationFlowsView {
    pub uiaa: bool,
    pub email: RegistrationRequirementView,
    pub registration_token: RegistrationRequirementView,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
#[serde(rename_all = "snake_case")]
pub enum RegistrationRequirementView {
    Unavailable,
    Optional,
    Required,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct SsoIdentityProviderView {
    pub id: String,
    pub name: String,
    pub icon: Option<String>,
    pub brand: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct SessionInfo {
    pub account_id: String,
    pub user_id: OwnedUserId,
    pub device_id: String,
    pub homeserver: String,
    pub needs_reauth: bool,
}

/// The account management part of the homeserver's OAuth 2.0 metadata (MSC4191).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct OAuthMetadataView {
    pub account_management_uri: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct HomeserverSoftwareView {
    pub name: Option<String>,
    pub version: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize)]
#[sable_macros::wire]
pub struct UploadsView {
    pub loaded: u64,
    pub total: u64,
    /// Set on the one update that follows an upload failing for good.
    pub failed: bool,
}

/// A long operation listed for the user once it turned out slow.
#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
pub struct TaskView {
    pub id: u64,
    pub kind: TaskKind,
    /// `None` while the task runs.
    pub failure: Option<RpcCode>,
}

/// Two tasks of the same kind are attempts at the same thing, so a success clears the
/// failure an earlier attempt left.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum TaskKind {
    /// The room list has nothing to show yet.
    FirstSync,
    Join {
        /// As the caller gave it, a room id or an alias.
        address: String,
    },
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum SyncStatus {
    Offline,
    Syncing,
    Live,
    Error { message: String },
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[sable_macros::wire]
#[expect(
    clippy::struct_excessive_bools,
    reason = "wire type mirroring the protocol"
)]
pub struct InboxItemView {
    pub room_id: String,
    pub event_id: String,
    pub ts: u64,
    pub sender: String,
    pub sender_name: Option<String>,
    pub body: Option<String>,
    pub emotes: Vec<PreviewEmote>,
    pub highlight: bool,
    pub is_direct: bool,
    pub encrypted: bool,
    pub read: bool,
    pub thread_root: Option<String>,
    pub reply: bool,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
#[expect(
    clippy::struct_excessive_bools,
    reason = "independent facts about one list"
)]
pub struct InboxStatusView {
    pub has_more: bool,
    /// Reading what the server counts as unread and the inbox does not hold yet.
    pub checking: bool,
    /// That has ended at least once, whether or not it worked.
    pub checked: bool,
    pub failed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct SpaceNotificationView {
    pub space_id: OwnedRoomId,
    pub mode: NotificationModeView,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct RoomSpaceModeView {
    pub room_id: OwnedRoomId,
    pub mode: NotificationModeView,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct SpaceNotificationsView {
    pub spaces: Vec<SpaceNotificationView>,
    /// These keep the account default instead of their space's mode.
    pub exempt_rooms: Vec<OwnedRoomId>,
    /// The mode each room's nearest space sets, whether or not the room follows it.
    pub rooms: Vec<RoomSpaceModeView>,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[sable_macros::wire]
pub struct BookmarkView {
    pub bookmark_id: String,
    pub room_id: String,
    pub event_id: String,
    pub room_name: Option<String>,
    pub sender: Option<String>,
    pub body_preview: Option<String>,
    pub bookmarked_ts: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[sable_macros::wire]
pub struct ThreadRefView {
    pub room_id: OwnedRoomId,
    pub event_id: OwnedEventId,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct ThreadMentionView {
    pub timestamp: u64,
    pub unread: bool,
}

#[derive(Debug, Clone, Serialize)]
#[sable_macros::wire]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum ThreadSidebarChange {
    /// The pinned and dismissed threads, as this account has them.
    Document {
        pins: Vec<ThreadRefView>,
        dismissed: Vec<ThreadRefView>,
    },
    /// A thread the sidebar may list. `active` is set when the account took part in it or was
    /// mentioned in it and has not dismissed it, and `timestamp` is then that activity.
    /// `root` is only sent when it changed.
    Thread {
        room_id: OwnedRoomId,
        root_id: OwnedEventId,
        timestamp: u64,
        active: bool,
        mention: Option<ThreadMentionView>,
        root: Option<Box<TimelineItemView>>,
    },
    Removed {
        room_id: OwnedRoomId,
        root_id: OwnedEventId,
    },
    /// Discovery for these rooms, or for every room when `room_ids` is `None`, may have missed
    /// activity, so the next `discover_threads` for them loads again.
    Stale { room_ids: Option<Vec<OwnedRoomId>> },
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[sable_macros::wire]
pub struct ThreadSidebarView {
    pub pins: Vec<ThreadRefView>,
    pub dismissed: Vec<ThreadRefView>,
}
