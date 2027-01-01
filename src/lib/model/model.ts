import type {
  ArgumentDraft,
  AttachmentInfoView,
  BotCommand,
  BotCommandDescription,
  BotCommandMatch,
  CalendarEntryView,
  CalendarItem,
  CalendarRsvpView,
  ComposerContent,
  ComposerPill,
  ChildOrder,
  ChildOrderOverride,
  DropInstruction,
  LayoutRef,
  InvocationResult,
  EventDraft,
  EventPreview,
  EmoteRecents,
  EmoteRecentsInput,
  EmbedLinkView,
  HierarchyRoomView,
  HierarchySection,
  JoinAddress,
  JoinCandidate,
  LobbyAction,
  LiteralValue,
  MatrixLink,
  MfmColor,
  MfmUnixtime,
  NotificationModeView,
  ParsedQuery,
  PushAlert,
  PushContent,
  PermissionGroup,
  PowerLevelLocation,
  PushNotification,
  ResolvedQuery,
  RoomSpacesView,
  RoomListItemView,
  RoomPowerLevelsView,
  SearchDirectory,
  SearchPerson,
  SearchRoom,
  RoomJoinRuleView,
  RsvpTally,
  SidebarItemView,
  PronounView,
  SearchOperator,
  SectionInputs as SectionInputsView,
  SlashParse,
  SpaceChildEdge,
  SpaceLeaveOrder,
  SpaceRoomInput,
  SuggestedOverride,
  TargetSuggestion,
  ViaSplit,
  WebPushValidation,
  ZonedInstant,
} from '#src/generated/protocol';
import loadWasm, * as wasm from '#src/generated/wasm/sable_model.js';
import modelWasm from '#src/generated/wasm/sable_model_bg.wasm?url';

export type ArgumentDrafts = Record<string, ArgumentDraft>;

let loading: Promise<unknown> | null = null;

export class ModelAssetError extends Error {
  constructor(readonly status: number) {
    super(`model wasm unavailable: ${String(status)}`);
    this.name = 'ModelAssetError';
  }
}

// The SPA fallback answers a missing asset with index.html and a 200, which cache.add would store as the model.
export async function fetchModel(): Promise<Response> {
  const response = await fetch(modelWasm);
  if (!response.ok || response.headers.get('content-type')?.includes('text/html')) {
    throw new ModelAssetError(response.status);
  }
  return response;
}

/** Every call below needs this to have settled once; a failed load is retried. */
export function loadModel(
  source: () => Promise<Response | ArrayBuffer> = fetchModel
): Promise<unknown> {
  const pending = (loading ??= loadWasm({ module_or_path: source() }).catch((error: unknown) => {
    loading = null;
    throw error;
  }));
  return pending;
}

/** Whether an image has more than one frame, or null for bytes it cannot read. */
export function imageIsAnimated(bytes: Uint8Array): boolean | null {
  return wasm.imageIsAnimated(bytes) ?? null;
}

/** Whether a video will be sent as a GIF: short, small and without sound. */
export function playsAsGif(bytes: Uint8Array, info: AttachmentInfoView | null): boolean {
  return wasm.playsAsGif(
    bytes,
    info?.duration_ms ?? undefined,
    info?.width ?? undefined,
    info?.height ?? undefined
  );
}

export function gifMaxBytes(): number {
  return wasm.gifMaxBytes();
}

export function parseSearchQuery(input: string): ParsedQuery {
  return JSON.parse(wasm.parseSearchQuery(input)) as ParsedQuery;
}

export function quickReactions(frequent: readonly string[], limit: number): string[] {
  return JSON.parse(wasm.quickReactions(JSON.stringify(frequent), limit)) as string[];
}

export function emoteRecents(input: EmoteRecentsInput): EmoteRecents {
  return JSON.parse(wasm.emoteRecents(JSON.stringify(input))) as EmoteRecents;
}

export function visibleName(name: string): string | null {
  return wasm.visibleName(name) ?? null;
}

export function proxyBody(
  prefix: string | null,
  suffix: string | null,
  keepTrigger: boolean,
  body: string
): string | null {
  return wasm.proxyBody(prefix ?? undefined, suffix ?? undefined, keepTrigger, body) ?? null;
}

export function searchOperators(): SearchOperator[] {
  return JSON.parse(wasm.searchOperators()) as SearchOperator[];
}

export function parseMatrixLink(href: string, linkHost: string): MatrixLink | null {
  return JSON.parse(wasm.parseMatrixLink(href, linkHost)) as MatrixLink | null;
}

export function nativeMatrixUri(href: string, linkHost: string): string | null {
  return wasm.nativeMatrixUri(href, linkHost) ?? null;
}

export function parseJoinAddress(input: string, linkHost: string): JoinAddress | null {
  return JSON.parse(wasm.parseJoinAddress(input, linkHost)) as JoinAddress | null;
}

export function mentionUri(id: string, via: readonly string[]): string | undefined {
  return wasm.mentionUri(id, [...via]);
}

export function splitVia(href: string): ViaSplit {
  return JSON.parse(wasm.splitVia(href)) as ViaSplit;
}

export function parseBotCommand(view: BotCommandDescription): BotCommand | null {
  return JSON.parse(wasm.parseBotCommand(JSON.stringify(view))) as BotCommand | null;
}

export function matchBotCommand(
  line: string,
  commands: readonly BotCommand[]
): BotCommandMatch | null {
  return JSON.parse(wasm.matchBotCommand(line, JSON.stringify(commands))) as BotCommandMatch | null;
}

export function draftsFromText(command: BotCommand, args: string): ArgumentDrafts {
  return JSON.parse(wasm.draftsFromText(JSON.stringify(command), args)) as ArgumentDrafts;
}

export function typedDrafts(command: BotCommand, args: string): ArgumentDrafts {
  return JSON.parse(wasm.typedDrafts(JSON.stringify(command), args)) as ArgumentDrafts;
}

export function buildInvocation(
  command: BotCommand,
  drafts: ArgumentDrafts,
  prefix: string,
  linkHost: string
): InvocationResult {
  return JSON.parse(
    wasm.buildInvocation(JSON.stringify(command), JSON.stringify(drafts), prefix, linkHost)
  ) as InvocationResult;
}

export function literalLabel(value: LiteralValue): string {
  return wasm.literalLabel(JSON.stringify(value));
}

export function parsePushPayload(raw: string | undefined): PushNotification | null {
  if (raw === undefined) return null;
  return JSON.parse(wasm.parsePushPayload(raw)) as PushNotification | null;
}

export function webPushValidation(raw: string | undefined): WebPushValidation | null {
  if (raw === undefined) return null;
  return JSON.parse(wasm.webPushValidation(raw)) as WebPushValidation | null;
}

export function validateRtcInviteSnapshot(
  event: unknown,
  events: readonly unknown[],
  userId: string,
  nowMs: number
): { expires_at_ms: number; has_video: boolean } | null {
  return JSON.parse(
    wasm.validateRtcInviteSnapshot(JSON.stringify(event), JSON.stringify(events), userId, nowMs)
  ) as { expires_at_ms: number; has_video: boolean } | null;
}

export function pushContent(content: unknown): PushContent {
  return JSON.parse(wasm.pushContent(JSON.stringify(content ?? null))) as PushContent;
}

export function roomTag(userId: string | null | undefined, roomId: string): string {
  return wasm.roomTag(userId ?? '', roomId);
}

export function silencedByRoomMode(
  notification: PushNotification,
  mode: NotificationModeView | null
): boolean {
  return wasm.silencedByRoomMode(JSON.stringify(notification), JSON.stringify(mode));
}

export function pushAlert(
  notification: PushNotification,
  roomName: string | null,
  showContent: boolean
): PushAlert | null {
  return JSON.parse(
    wasm.pushAlert(JSON.stringify(notification), roomName ?? undefined, showContent)
  ) as PushAlert | null;
}

export function activeElsewhere(content: unknown, ownDeviceId: string, nowMs: number): boolean {
  return wasm.activeElsewhere(JSON.stringify(content), ownDeviceId, nowMs);
}

export function slashCommandNames(developer: boolean): string[] {
  return JSON.parse(wasm.slashCommandNames(developer)) as string[];
}

export function parseSlash(
  body: string,
  formatted: string | null,
  linkHost: string,
  now = Date.now()
): SlashParse {
  return JSON.parse(wasm.parseSlash(body, formatted ?? undefined, now, linkHost)) as SlashParse;
}

export function pronounSets(text: string): PronounView[] {
  return JSON.parse(wasm.pronounSets(text)) as PronounView[];
}

export function embedLink(url: string): EmbedLinkView | null {
  return JSON.parse(wasm.embedLink(url)) as EmbedLinkView | null;
}

const MFM_SPAN_LIMIT = 2048;

export function normalizeMfmHex(value: string): string | undefined {
  return wasm.normalizeMfmHex(value);
}

export function isOpaqueMatrixColor(value: string): boolean {
  return wasm.isOpaqueMatrixColor(value);
}

/** The serializer probes every offset, so anything that is not `$[` stays on this side. */
export function parseMfmColor(src: string): MfmColor | null {
  if (!src.startsWith('$[')) return null;
  return JSON.parse(wasm.parseMfmColor(src.slice(0, MFM_SPAN_LIMIT))) as MfmColor | null;
}

export function parseMfmUnixtime(src: string): MfmUnixtime | null {
  if (!src.startsWith('$[')) return null;
  return JSON.parse(wasm.parseMfmUnixtime(src.slice(0, MFM_SPAN_LIMIT))) as MfmUnixtime | null;
}

export function canonicalDatetime(value: string): string | null {
  return wasm.canonicalDatetime(value) ?? null;
}

export function parseZonedDatetime(value: string): ZonedInstant | null {
  return JSON.parse(wasm.parseZonedDatetime(value)) as ZonedInstant | null;
}

export function unixSecondsOf(datetime: string): string | null {
  return wasm.unixSecondsOf(datetime) ?? null;
}

export function readCalendarEntries(entries: readonly CalendarEntryView[]): CalendarItem[] {
  return JSON.parse(wasm.readCalendarEntries(JSON.stringify(entries))) as CalendarItem[];
}

export function calendarWallTimes(item: CalendarItem, before: string): string[] {
  return JSON.parse(wasm.calendarWallTimes(JSON.stringify(item), before)) as string[];
}

export function tallyRsvps(
  rsvps: readonly CalendarRsvpView[],
  uid: string,
  recurrenceId: string | null,
  userId: string | null
): RsvpTally {
  return JSON.parse(
    wasm.tallyRsvps(JSON.stringify(rsvps), uid, recurrenceId ?? undefined, userId ?? undefined)
  ) as RsvpTally;
}

export function buildCalendarEvent(
  draft: EventDraft,
  base: Record<string, unknown> | null,
  uid: string,
  now: number,
  timeZone: string
): Record<string, unknown> {
  return JSON.parse(
    wasm.buildCalendarEvent(JSON.stringify(draft), JSON.stringify(base), uid, now, timeZone)
  ) as Record<string, unknown>;
}

export function lobbyAction(
  joinRule: RoomJoinRuleView,
  invited: boolean,
  inParent = true
): LobbyAction | null {
  return JSON.parse(
    wasm.lobbyAction(JSON.stringify(joinRule), invited, inParent)
  ) as LobbyAction | null;
}

export function mergeHierarchyRooms(
  local: readonly HierarchyRoomView[],
  fetched: readonly HierarchyRoomView[]
): HierarchyRoomView[] {
  return JSON.parse(
    wasm.mergeHierarchyRooms(JSON.stringify(local), JSON.stringify(fetched))
  ) as HierarchyRoomView[];
}

export function toSpaceRoom(room: RoomListItemView): SpaceRoomInput {
  return {
    room_id: room.room_id,
    display_name: room.display_name,
    is_space: room.room_kind === 'space',
    joined: room.state === 'joined',
    tombstoned: room.is_tombstoned,
    children: room.space_children,
    canonical_alias: room.canonical_alias,
    name: room.name,
    topic: room.topic,
    avatar_url: room.avatar_url,
    join_rule: room.join_rule,
  };
}

/** The space and what this account's own room list says it holds. */
export function localHierarchyRooms(
  rooms: readonly RoomListItemView[],
  rootId: string
): HierarchyRoomView[] {
  return JSON.parse(
    wasm.localHierarchyRooms(JSON.stringify(rooms.map(toSpaceRoom)), rootId)
  ) as HierarchyRoomView[];
}

export function spaceLeaveOrder(
  rooms: readonly RoomListItemView[],
  rootId: string
): SpaceLeaveOrder {
  return JSON.parse(
    wasm.spaceLeaveOrder(JSON.stringify(rooms.map(toSpaceRoom)), rootId)
  ) as SpaceLeaveOrder;
}

/** What the core ships with the room list sections, for a painted snapshot and fixtures. */
export function roomSpaces(rooms: readonly RoomListItemView[]): RoomSpacesView[] {
  return JSON.parse(wasm.roomSpaces(JSON.stringify(rooms.map(toSpaceRoom)))) as RoomSpacesView[];
}

export function reorderChildren(
  children: readonly ChildOrder[],
  roomId: string,
  targetIndex: number
): ChildOrder[] {
  return JSON.parse(
    wasm.reorderChildren(JSON.stringify(children), roomId, targetIndex)
  ) as ChildOrder[];
}

export function mergeSettings(
  base: unknown,
  local: unknown,
  remote: unknown,
  version: number
): unknown {
  return JSON.parse(
    wasm.mergeSettings(
      JSON.stringify(base ?? null),
      JSON.stringify(local ?? null),
      JSON.stringify(remote ?? null),
      version
    )
  ) as unknown;
}

export function sortEdges(edges: readonly SpaceChildEdge[]): SpaceChildEdge[] {
  return JSON.parse(wasm.sortEdges(JSON.stringify(edges))) as SpaceChildEdge[];
}

/** Every level counts as loaded unless `loaded` says otherwise. */
export type SectionInputs = {
  loaded?: Iterable<string>;
  failed?: Iterable<string>;
  keepEmpty?: Iterable<string>;
  joined?: Iterable<string>;
  invited?: Iterable<string>;
};

export function buildHierarchySections(
  rooms: readonly HierarchyRoomView[],
  rootId: string,
  inputs: SectionInputs = {}
): HierarchySection[] {
  const sets: SectionInputsView = {
    loaded: inputs.loaded === undefined ? null : [...inputs.loaded],
    failed: [...(inputs.failed ?? [])],
    keep_empty: [...(inputs.keepEmpty ?? [])],
    joined: [...(inputs.joined ?? [])],
    invited: [...(inputs.invited ?? [])],
  };
  return JSON.parse(
    wasm.buildHierarchySections(JSON.stringify(rooms), rootId, JSON.stringify(sets))
  ) as HierarchySection[];
}

export function joinCandidates(
  sections: readonly HierarchySection[],
  joined: Iterable<string>
): JoinCandidate[] {
  return JSON.parse(wasm.joinCandidates(JSON.stringify(sections), [...joined])) as JoinCandidate[];
}

export function applyChildOverrides(
  rooms: readonly HierarchyRoomView[],
  overrides: readonly ChildOrderOverride[]
): HierarchyRoomView[] {
  return JSON.parse(
    wasm.applyChildOverrides(JSON.stringify(rooms), JSON.stringify(overrides))
  ) as HierarchyRoomView[];
}

export function applySuggestedOverrides(
  rooms: readonly HierarchyRoomView[],
  overrides: readonly SuggestedOverride[]
): HierarchyRoomView[] {
  return JSON.parse(
    wasm.applySuggestedOverrides(JSON.stringify(rooms), JSON.stringify(overrides))
  ) as HierarchyRoomView[];
}

function items(value: string): SidebarItemView[] {
  return JSON.parse(value) as SidebarItemView[];
}

function ids(value: string): string[] {
  return JSON.parse(value) as string[];
}

export function layoutSpaceIds(layout: readonly SidebarItemView[]): string[] {
  return ids(wasm.layoutSpaceIds(JSON.stringify(layout)));
}

export function mergeSpaces(
  layout: readonly SidebarItemView[],
  spaceIds: readonly string[]
): SidebarItemView[] {
  return items(wasm.mergeSpaces(JSON.stringify(layout), JSON.stringify(spaceIds)));
}

export function withSpace(layout: readonly SidebarItemView[], roomId: string): SidebarItemView[] {
  return items(wasm.withSpace(JSON.stringify(layout), roomId));
}

export function withoutSpace(
  layout: readonly SidebarItemView[],
  roomId: string
): SidebarItemView[] {
  return items(wasm.withoutSpace(JSON.stringify(layout), roomId));
}

export function rememberSpaceIds(known: readonly string[], current: readonly string[]): string[] {
  return ids(wasm.rememberSpaceIds(JSON.stringify(known), JSON.stringify(current)));
}

export function orderedKnownSpaceIds(
  known: readonly string[],
  current: readonly string[]
): string[] {
  return ids(wasm.orderedKnownSpaceIds(JSON.stringify(known), JSON.stringify(current)));
}

export function renameFolder(
  layout: readonly SidebarItemView[],
  folderId: string,
  name: string
): SidebarItemView[] {
  return items(wasm.renameFolder(JSON.stringify(layout), folderId, name));
}

export function setFolderIcon(
  layout: readonly SidebarItemView[],
  folderId: string,
  icon: string | null
): SidebarItemView[] {
  return items(wasm.setFolderIcon(JSON.stringify(layout), folderId, icon));
}

export function ungroupFolder(
  layout: readonly SidebarItemView[],
  folderId: string
): SidebarItemView[] {
  return items(wasm.ungroupFolder(JSON.stringify(layout), folderId));
}

export function removeFromFolder(
  layout: readonly SidebarItemView[],
  roomId: string,
  folderId: string
): SidebarItemView[] {
  return items(wasm.removeFromFolder(JSON.stringify(layout), roomId, folderId));
}

export function applyLayoutDrop(
  layout: readonly SidebarItemView[],
  source: LayoutRef,
  target: LayoutRef,
  instruction: DropInstruction,
  newFolderId: string
): SidebarItemView[] {
  return items(
    wasm.applyDrop(
      JSON.stringify(layout),
      JSON.stringify(source),
      JSON.stringify(target),
      JSON.stringify(instruction),
      newFolderId
    )
  );
}

export function eventPreview(source: unknown): EventPreview | null {
  return JSON.parse(wasm.eventPreview(JSON.stringify(source))) as EventPreview | null;
}

export function permissionGroups(isSpace: boolean): PermissionGroup[] {
  return JSON.parse(wasm.permissionGroups(isSpace)) as PermissionGroup[];
}

export function effectiveLevel(levels: RoomPowerLevelsView, location: PowerLevelLocation): number {
  return JSON.parse(
    wasm.effectiveLevel(JSON.stringify(levels), JSON.stringify(location))
  ) as number;
}

export function canSendState(
  levels: RoomPowerLevelsView | null,
  ownPowerLevel: number,
  eventType: string
): boolean {
  return levels !== null && wasm.canSendState(JSON.stringify(levels), ownPowerLevel, eventType);
}

const encoded = new WeakMap<object, string>();

/** A directory is rebuilt only when the room list changes, so its JSON is kept. */
function encode(value: object): string {
  let json = encoded.get(value);
  if (json === undefined) {
    json = JSON.stringify(value);
    encoded.set(value, json);
  }
  return json;
}

export function resolveSearchQuery(query: string, directory: SearchDirectory): ResolvedQuery {
  return JSON.parse(wasm.resolveSearchQuery(query, encode(directory))) as ResolvedQuery;
}

export function resolveRoomTarget(rooms: readonly SearchRoom[], value: string): string | undefined {
  return wasm.resolveRoomTarget(encode(rooms), value);
}

export function resolveSpaceTarget(
  rooms: readonly SearchRoom[],
  value: string
): string | undefined {
  return wasm.resolveSpaceTarget(encode(rooms), value);
}

export function suggestRoomTarget(
  rooms: readonly SearchRoom[],
  value: string,
  spacesOnly = false
): TargetSuggestion | undefined {
  return (
    (JSON.parse(
      wasm.suggestRoomTarget(encode(rooms), value, spacesOnly)
    ) as TargetSuggestion | null) ?? undefined
  );
}

export function suggestPersonTarget(
  people: readonly SearchPerson[],
  value: string
): TargetSuggestion | undefined {
  return (
    (JSON.parse(wasm.suggestPersonTarget(encode(people), value)) as TargetSuggestion | null) ??
    undefined
  );
}

export function normalizeShortcode(raw: string): string {
  return wasm.normalizeShortcode(raw);
}

export function uniqueShortcode(shortcode: string, taken: Iterable<string>): string {
  return wasm.uniqueShortcode(shortcode, [...taken]);
}

export function invalidShortcode(
  images: readonly { shortcode: string }[],
  original: readonly { shortcode: string }[]
): string | null {
  return (
    wasm.invalidShortcode(
      images.map((image) => image.shortcode),
      original.map((image) => image.shortcode)
    ) ?? null
  );
}

export function shortcodeWithoutExtension(fileName: string): string {
  return wasm.shortcodeWithoutExtension(fileName);
}

export function reactionKey(content: unknown): string | null {
  return wasm.reactionKey(JSON.stringify(content ?? null)) ?? null;
}

export function markdownToContent(
  markdown: string,
  pills: readonly ComposerPill[],
  linkHost: string,
  convertMatrixLinks = true
): ComposerContent {
  return JSON.parse(
    wasm.markdownToContent(markdown, JSON.stringify(pills), linkHost, convertMatrixLinks)
  ) as ComposerContent;
}

export function markdownToDoc(markdown: string, pills: readonly ComposerPill[]): unknown {
  return JSON.parse(wasm.markdownToDoc(markdown, JSON.stringify(pills)));
}

export function topicToHtml(topic: string): string {
  return wasm.topicToHtml(topic);
}

export function receiverFormats(text: string): boolean {
  return wasm.receiverFormats(text);
}
