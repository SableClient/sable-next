import type {
  PackImageInfoView,
  ImageSourcePackView,
  ImageSourcePackReferenceView,
  MessageKind,
  PerMessageProfileView,
  PersonaView,
  TimelineItemView,
  UrlPreviewView,
} from '#src/generated/protocol';

import { embedServiceUrl } from '#lib/config/embed-service.js';
import { runtimeConfig } from '#lib/config/runtime-config.js';
import { t } from '#lib/i18n.js';
import type { CoreClient, OutgoingMentions } from '#lib/core/client.svelte.js';
import type {
  ScheduledAttachment,
  SendAttachmentOptions,
  SendGalleryOptions,
} from '#lib/core/media.svelte.js';
import { editMessage, sendMessage } from '#lib/core/api/messages.svelte.js';
import type { BotCommandInvocation } from '#lib/features/composer/bot-commands.js';
import {
  readEdit,
  readReply,
  writeEdit,
  writeReply,
} from '#lib/composer/composer-drafts.svelte.js';
import type { Node as ProseMirrorNode } from 'prosemirror-model';

import {
  formattedForEditing,
  type ComposerContext,
  type ScheduledRelation,
  type ScheduledTarget,
} from '#lib/composer/composer-context.js';
import { ScheduledOriginalKept } from '#lib/features/composer/send-failure.js';
import {
  applySed,
  applySedToHtml,
  parseSed,
  type SedEdit,
} from '#lib/features/composer/sed-edit.js';
import { runSlash, SlashError } from '#lib/features/composer/slash-commands.js';
import { matrixToUrl, toRoute } from '#lib/rooms/permalink.js';
import { openFindOrJoin } from '#lib/ui/find-or-join-state.svelte.js';
import {
  gifFilename,
  isAllowedGifMediaUrl,
  isUploadedGifSource,
  proxiedGif,
  type GifResult,
} from '#lib/gif/providers.js';
import { replyPreviewBody, type ReplyVersion } from '#lib/features/room/messages/reply-preview.js';
import { isMediaCaptionContent } from '#lib/features/room/messages/media-caption.js';
import {
  outgoingPreviewableLinks,
  previewWhitelistEntry,
} from '#lib/features/room/media/link-preview.js';
import {
  previewSources,
  resolveUrlPreview,
  usesTunnel,
} from '#lib/features/room/media/link-preview-cache.js';
import { projectPersona, senderDisplayName } from '#lib/personas/persona.js';
import type { PersonaStore } from '#lib/personas/personas.svelte.js';
import { outgoingPersona } from '#lib/personas/outgoing-persona.js';
import type { RoomTimeline } from '#lib/rooms/timeline.svelte.js';
import { stateEventText } from '#lib/features/room/timeline/state-event-text.js';
import { isMessageRow } from '#lib/features/room/timeline/timeline-format.js';
import { preferences } from '#lib/settings/preferences.svelte.js';
import { TimeoutError, withTimeout } from '#lib/timeout.js';
import { toasts } from '#lib/ui/toasts.svelte.js';

const NO_MENTIONS: OutgoingMentions = { user_ids: [], room: false };
const SEND_PREVIEW_WAIT_MS = 1_500;
const GIF_FETCH_TIMEOUT_MS = 60_000;

export type ConversationSendResult = { kind: 'gifSearch'; query: string };

export type ConversationDeps = {
  core: CoreClient;
  personas: PersonaStore;
  timeline: RoomTimeline;
  roomId: () => string;
  spaceIds?: (roomId: string) => readonly string[];
  encrypted?: () => boolean | null;
  publicRoom?: () => boolean;
  beforeSend?: () => Promise<void>;
  afterSend?: (roomId: string) => void;
  threadRoot?: string | null;
  canRedactOwn?: () => boolean;
  /** Messages shown from outside the timeline, such as forum posts older than what it has loaded. */
  findItem?: (eventId: string) => TimelineItemView | undefined;
};

function failed(action: string): (error: unknown) => void {
  return (error) => {
    console.warn(`[sable room] ${action} failed`, error);
  };
}

const ENCRYPTION_PREPARATION_INTERVAL_MS = 60_000;

function withReplyAuthor(userIds: readonly string[], reply: ComposerContext | null): string[] {
  return reply && !reply.silentReply && reply.senderId
    ? [...userIds, reply.senderId]
    : [...userIds];
}

export class Conversation {
  #context = $state<ComposerContext | null>(null);
  readonly restored: ComposerContext | null;
  scheduledRevision = $state(0);
  forumTitle = $state('');
  #editsInFlight = $state(0);
  dismissedPreviews = $state.raw<string[]>([]);

  readonly #core: CoreClient;
  readonly #personas: PersonaStore;
  readonly #timeline: RoomTimeline;
  readonly #roomId: () => string;
  readonly #spaceIds: (roomId: string) => readonly string[];
  readonly #encrypted: () => boolean | null;
  readonly #publicRoom: () => boolean;
  readonly #threadRoot: string | null;
  readonly #canRedactOwn: () => boolean;
  readonly #findItem: (eventId: string) => TimelineItemView | undefined;
  readonly #beforeSend: () => Promise<void>;
  readonly #afterSend: (roomId: string) => void;
  /* eslint-disable-next-line svelte/prefer-svelte-reactivity */
  readonly #requestedDetails = new Set<string>();

  constructor({
    core,
    personas,
    timeline,
    roomId,
    spaceIds = () => [],
    encrypted,
    publicRoom,
    beforeSend = () => Promise.resolve(),
    afterSend = () => {},
    threadRoot = null,
    canRedactOwn = () => true,
    findItem = () => undefined,
  }: ConversationDeps) {
    this.#core = core;
    this.#personas = personas;
    this.#timeline = timeline;
    this.#roomId = roomId;
    this.#spaceIds = spaceIds;
    this.#encrypted = encrypted ?? (() => null);
    this.#publicRoom = publicRoom ?? (() => false);
    this.#threadRoot = threadRoot;
    this.#canRedactOwn = canRedactOwn;
    this.#findItem = findItem;
    this.#beforeSend = beforeSend;
    this.#afterSend = afterSend;
    this.restored = this.#savedContext();
    this.#context = this.restored;
    this.forumTitle = this.restored?.forumTitle ?? '';
  }

  get sendingEdit(): boolean {
    return this.#editsInFlight > 0;
  }

  get context(): ComposerContext | null {
    return this.#context;
  }

  followRoom(): void {
    this.#context = this.#savedContext();
    this.forumTitle = this.#context?.forumTitle ?? '';
    this.dismissedPreviews = [];
  }

  set context(value: ComposerContext | null) {
    this.#context = value;
    writeReply(this.#replyKey(), value?.kind === 'reply' ? value : null, this.#accountId());
    if (value?.kind !== 'edit' && value?.kind !== 'schedule') {
      writeEdit(this.#replyKey(), null, this.#accountId());
    }
  }

  #savedContext(): ComposerContext | null {
    const key = this.#replyKey();
    return readEdit(key, this.#accountId())?.context ?? readReply(key, this.#accountId()) ?? null;
  }

  #replyKey(): string {
    return this.#threadRoot === null ? this.#roomId() : `${this.#roomId()}/${this.#threadRoot}`;
  }

  #accountId(): string {
    return this.#core.session?.account_id ?? '';
  }

  get threadRoot(): string | null {
    return this.#threadRoot;
  }

  readonly loadLinkPreview = async (url: string): Promise<UrlPreviewView | null> => {
    const preview = await resolveUrlPreview(
      this.#core.rpc.messages,
      url,
      previewSources(this.#encrypted()),
      usesTunnel(this.#encrypted(), this.#publicRoom())
    );
    if (preview !== null) {
      void this.#core.rpc.messages
        .preparePreviewImages({ room_id: this.#roomId(), previews: [preview] })
        .catch((error: unknown) => {
          console.debug('[sable composer] preview images not prepared', error);
        });
    }
    return preview;
  };

  async #bundledLinkPreviews(
    html: string | null,
    body: string,
    dismissed: readonly string[]
  ): Promise<{ previews: UrlPreviewView[]; suppressed: boolean }> {
    const links = outgoingPreviewableLinks(html, body).filter((url) => body.includes(url));
    const wanted = links.filter((url) => !dismissed.includes(url));
    const previews = await Promise.all(
      wanted.map(async (url) => {
        const preview = await withTimeout(this.loadLinkPreview(url), SEND_PREVIEW_WAIT_MS).catch(
          (error: unknown) => {
            if (error instanceof TimeoutError) return null;
            throw error;
          }
        );
        return preview ?? previewWhitelistEntry(url);
      })
    );
    return {
      previews,
      suppressed: links.length > 0 && wanted.length === 0,
    };
  }

  readonly dismissPreview = (url: string): void => {
    if (!this.dismissedPreviews.includes(url))
      this.dismissedPreviews = [...this.dismissedPreviews, url];
  };

  readonly sendMessage = async (
    targetRoomId: string,
    body: string,
    formatted: string | null = null,
    mentions: OutgoingMentions = NO_MENTIONS,
    imageSourcePacks: ImageSourcePackReferenceView[] = []
  ): Promise<ConversationSendResult | undefined> => {
    const pending = this.context;
    if (body === '' && !(pending?.kind === 'edit' && pending.mediaCaption)) return;

    if (pending?.kind === 'edit') {
      const edited = this.#editTarget(pending.eventId, pending.timelineItemId);
      const forumTitle = this.forumTitle;
      const unchanged =
        body === pending.body &&
        (formatted === null || formatted === pending.html) &&
        (pending.persona ?? null) === (edited?.per_message_profile ?? null) &&
        forumTitle === (edited?.forum_title ?? '');
      if (unchanged) {
        this.context = null;
        return;
      }
      await this.#sendingFrom(pending, async () => {
        await this.#beforeSend();
        await editMessage(
          this.#core.rpc,
          targetRoomId,
          edited?.event_id ?? (pending.eventId.startsWith('$') ? pending.eventId : null),
          body,
          {
            transaction_id: edited?.event_id ? null : edited?.transaction_id,
            formatted,
            mentions: [...mentions.user_ids],
            mentions_room: mentions.room,
            kind: editedKind(edited),
            media_caption: pending.mediaCaption,
            thread_root: this.#threadRoot,
            persona: pending.persona ?? null,
            forum_title: forumTitle,
          }
        );
      });
      return;
    }

    const sed = preferences.sedEdits ? parseSed(body) : null;
    if (sed) {
      await this.#sedEdit(targetRoomId, sed);
      this.context = null;
      return;
    }

    await this.#beforeSend();
    const outcome = await runSlash(body, {
      roomId: targetRoomId,
      userId: this.#core.session?.user_id ?? null,
      formatted,
      developerTools: preferences.developerTools,
      rpc: this.#core.rpc,
      personas: this.#personas,
      e2eePolicy: () => this.#core.e2eePolicy(),
      persona: () => this.#personaFor(targetRoomId, '', null).persona,
    });
    if (outcome.kind === 'done') {
      if (outcome.notice) toasts.info(t(outcome.notice.key, outcome.notice.values));
      this.context = null;
      return;
    }
    if (outcome.kind === 'gifSearch') {
      this.context = null;
      return outcome;
    }
    if (outcome.kind === 'join') {
      this.context = null;
      const route = outcome.address.startsWith('!') ? toRoute(outcome.via) : null;
      openFindOrJoin(
        route ? matrixToUrl({ roomId: outcome.address, via: route }) : outcome.address
      );
      return;
    }

    await this.#personas.ready();
    const untouched = outcome.body === body;
    const outgoing = this.#personaFor(
      targetRoomId,
      outcome.body,
      untouched ? (outcome.formatted ?? formatted) : (outcome.formatted ?? null)
    );
    if (outgoing.body === '') return;
    await this.#sendingFrom(pending, async () => {
      const dismissed = this.dismissedPreviews;
      this.dismissedPreviews = [];
      const { previews: linkPreviews, suppressed } = await this.#bundledLinkPreviews(
        outgoing.formatted,
        outgoing.body,
        dismissed
      );
      await sendMessage(this.#core.rpc, targetRoomId, outgoing.body, {
        in_reply_to: pending?.eventId ?? null,
        thread_root: this.#threadRoot,
        formatted: outgoing.formatted,
        mentions: withReplyAuthor(
          untouched || outcome.verbatim === true ? mentions.user_ids : [],
          pending?.kind === 'reply' ? pending : null
        ),
        mentions_room: untouched || outcome.verbatim === true ? mentions.room : false,
        silent_reply: pending?.silentReply ?? false,
        kind: outcome.msgtype,
        persona: outgoing.persona,
        link_previews: linkPreviews,
        no_link_previews: suppressed,
        image_source_packs: imageSourcePacks,
        forum_title: this.#threadRoot === null && !pending?.eventId ? this.forumTitle : null,
      });
      this.#afterSend(targetRoomId);
      this.forumTitle = '';
    });
  };

  async #sendingFrom(pending: ComposerContext | null, send: () => Promise<void>): Promise<void> {
    const key = this.#replyKey();
    const accountId = this.#accountId();
    const stillOpen = () => key === this.#replyKey() && accountId === this.#accountId();
    const unsent = pending?.kind === 'edit' ? { ...pending, forumTitle: this.forumTitle } : pending;
    if (this.inlineEdit) {
      await send();
      if (stillOpen()) this.context = null;
      else writeEdit(key, null, accountId);
      return;
    }
    this.context = null;
    if (unsent?.kind === 'edit') {
      this.forumTitle = '';
      this.#editsInFlight += 1;
    }
    try {
      await send();
    } catch (error) {
      if (stillOpen()) {
        if (this.#context === null) {
          this.context = unsent;
          if (unsent?.kind === 'edit') this.forumTitle = unsent.forumTitle ?? '';
        }
      } else if (unsent?.kind === 'edit') {
        if (!readEdit(key, accountId)) writeEdit(key, { context: unsent, doc: null }, accountId);
      } else if (unsent && !readReply(key, accountId)) {
        writeReply(key, unsent, accountId);
      }
      throw error;
    } finally {
      if (unsent?.kind === 'edit') this.#editsInFlight -= 1;
    }
  }

  readonly sendBotCommand = async (
    targetRoomId: string,
    bot: string,
    body: string,
    invocation: BotCommandInvocation
  ): Promise<void> => {
    const pending = this.context?.kind === 'reply' ? this.context : null;
    await this.#beforeSend();
    const profile = this.#personaFor(targetRoomId, '', null).persona;
    await sendMessage(this.#core.rpc, targetRoomId, body, {
      in_reply_to: pending?.eventId ?? null,
      thread_root: this.#threadRoot,
      mentions: [bot],
      mentions_room: false,
      silent_reply: pending?.silentReply ?? false,
      bot_command: invocation,
      persona: profile ? { ...profile, has_fallback: false } : null,
    });
    if (pending) this.context = null;
  };

  readonly sendAttachment = async (
    targetRoomId: string,
    file: File,
    options: SendAttachmentOptions = {}
  ): Promise<void> => {
    await this.#beforeSend();
    const outgoing = this.#personaFor(
      targetRoomId,
      options.caption ?? '',
      options.formattedCaption ?? null
    );
    const reply = this.#consumeReply();
    await this.#core.media.sendAttachment(targetRoomId, file, {
      ...options,
      caption: options.caption == null ? options.caption : outgoing.body,
      formattedCaption: outgoing.formatted,
      mentions: {
        room: options.mentions?.room ?? false,
        user_ids: withReplyAuthor(options.mentions?.user_ids ?? [], reply),
      },
      inReplyTo: reply?.eventId ?? null,
      silentReply: reply?.silentReply ?? options.silentReply ?? false,
      threadRoot: this.#threadRoot,
      persona: outgoing.persona,
    });
    this.#afterSend(targetRoomId);
  };

  readonly sendGallery = async (
    targetRoomId: string,
    files: readonly File[],
    options: SendGalleryOptions = {}
  ): Promise<void> => {
    await this.#beforeSend();
    const outgoing = this.#personaFor(
      targetRoomId,
      options.caption ?? '',
      options.formattedCaption ?? null
    );
    const reply = this.#consumeReply();
    await this.#core.media.sendGallery(targetRoomId, files, {
      ...options,
      caption: options.caption == null ? options.caption : outgoing.body,
      formattedCaption: outgoing.formatted,
      persona: outgoing.persona,
      mentions: {
        room: options.mentions?.room ?? false,
        user_ids: withReplyAuthor(options.mentions?.user_ids ?? [], reply),
      },
      inReplyTo: reply?.eventId ?? null,
      silentReply: reply?.silentReply ?? options.silentReply ?? false,
      threadRoot: this.#threadRoot,
    });
    this.#afterSend(targetRoomId);
  };

  readonly sendSticker = async (
    targetRoomId: string,
    url: string,
    body: string,
    info: PackImageInfoView | null = null,
    sourcePack: ImageSourcePackView | null = null
  ): Promise<void> => {
    await this.#beforeSend();
    await this.#core.rpc.messages.sendSticker({
      room_id: targetRoomId,
      url,
      body,
      info,
      source_pack: $state.snapshot(sourcePack),
      ...this.#replyTarget(),
      persona: $state.snapshot(this.#personaFor(targetRoomId, '', null).persona),
    });
  };

  readonly sendGif = async (targetRoomId: string, gif: GifResult): Promise<void> => {
    if (preferences.reuploadGifs && !isUploadedGifSource(gif.mediaUrl)) {
      if (!isAllowedGifMediaUrl(gif.mediaUrl)) throw new Error('GIF is not from a known provider');
      const service = (await runtimeConfig()).embeds.serviceUrl;
      if (service === null) throw new Error('no embed service to fetch the GIF through');
      const response = await fetch(embedServiceUrl(service, 'gifs/media', { url: gif.mediaUrl }), {
        signal: AbortSignal.timeout(GIF_FETCH_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`HTTP ${String(response.status)}`);
      const name = gifFilename(gif.title, gif.mimetype);
      await this.sendAttachment(
        targetRoomId,
        new File([await response.blob()], name, { type: gif.mimetype })
      );
      return;
    }

    await this.#beforeSend();
    const { gifs } = await runtimeConfig();
    const proxied = proxiedGif(gif, gifs.proxyUrl);
    if (!proxied) throw new Error('no GIF proxy route for this result');

    await this.#core.rpc.messages.sendGif({
      room_id: targetRoomId,
      url: proxied.mxcUrl,
      body: gifFilename(gif.title, proxied.mimetype),
      width: gif.width || null,
      height: gif.height || null,
      mimetype: proxied.mimetype,
      size: gif.size > 0 ? gif.size : null,
      ...this.#replyTarget(),
      persona: $state.snapshot(this.#personaFor(targetRoomId, '', null).persona),
    });
  };

  readonly createPoll = async (
    targetRoomId: string,
    question: string,
    answers: string[],
    undisclosed: boolean,
    maxSelections: number = 1
  ): Promise<void> => {
    await this.#beforeSend();
    await this.#core.rpc.messages.createPoll({
      room_id: targetRoomId,
      persona: $state.snapshot(this.#personaFor(targetRoomId, '', null).persona),
      question,
      answers: [...answers],
      undisclosed,
      max_selections: maxSelections,
      thread_root: this.#threadRoot,
    });
  };

  readonly sendLocation = async (
    targetRoomId: string,
    body: string,
    geoUri: string
  ): Promise<void> => {
    await this.#beforeSend();
    await this.#core.rpc.messages.sendLocation({
      room_id: targetRoomId,
      persona: $state.snapshot(this.#personaFor(targetRoomId, '', null).persona),
      body,
      geo_uri: geoUri,
      ...this.#replyTarget(),
    });
  };

  readonly schedule = async (
    targetRoomId: string,
    body: string,
    formatted: string | null,
    dueTs: number,
    attachments: readonly ScheduledAttachment[] = []
  ): Promise<void> => {
    if (dueTs <= Date.now()) return;

    const replacing = this.context?.kind === 'schedule' ? this.context : null;
    const reply = this.context?.kind === 'reply' ? this.context : null;
    const relation = replacing?.scheduled?.relation ?? {
      in_reply_to: reply?.eventId ?? null,
      silent_reply: reply?.silentReply ?? false,
      thread_root: this.#threadRoot,
    };
    const book = () =>
      this.#bookSchedule(targetRoomId, body, formatted, dueTs, attachments, relation);
    await (reply === null ? book() : this.#sendingFrom(reply, book));
    if (replacing === null) {
      this.scheduledRevision += 1;
      return;
    }

    this.context = null;
    try {
      await this.#core.rpc.messages.cancelScheduled({ delay_id: replacing.eventId });
    } catch (error) {
      throw new ScheduledOriginalKept(error);
    } finally {
      this.scheduledRevision += 1;
    }
  };

  async #bookSchedule(
    targetRoomId: string,
    body: string,
    formatted: string | null,
    dueTs: number,
    attachments: readonly ScheduledAttachment[],
    relation: ScheduledRelation
  ): Promise<void> {
    const delayIds: string[] = [];
    try {
      for (const { file, spoiler, alt, gif } of attachments) {
        delayIds.push(
          await this.#core.media.scheduleAttachment(targetRoomId, file, dueTs, {
            spoiler,
            alt,
            gif,
            persona: this.#personaFor(targetRoomId, '', null).persona,
            inReplyTo: relation.in_reply_to,
            silentReply: relation.silent_reply,
            threadRoot: relation.thread_root,
          })
        );
        relation = { ...relation, in_reply_to: null, silent_reply: false };
      }
      if (body === '') return;
      const outgoing = this.#personaFor(targetRoomId, body, formatted);
      await this.#core.rpc.messages.schedule({
        room_id: targetRoomId,
        body: outgoing.body,
        formatted: outgoing.formatted,
        persona: $state.snapshot(outgoing.persona),
        delay_ms: Math.max(0, dueTs - Date.now()),
        ...relation,
      });
    } catch (error) {
      await Promise.allSettled(
        delayIds.map((delayId) => this.#core.rpc.messages.cancelScheduled({ delay_id: delayId }))
      );
      throw error;
    }
  }

  readonly editScheduled = (
    id: string,
    body: string,
    html: string | null,
    scheduled: ScheduledTarget
  ): void => {
    this.context = { kind: 'schedule', eventId: id, body, html, scheduled };
  };

  readonly setTyping = async (targetRoomId: string, typing: boolean): Promise<void> => {
    if (!targetRoomId.startsWith('!')) return;
    if (typing) this.#prepareToEncrypt(targetRoomId);
    if (!preferences.sendTypingNotifications) return;
    await this.#core.rpc.messages.setTyping({ room_id: targetRoomId, typing });
  };

  /* eslint-disable-next-line svelte/prefer-svelte-reactivity */
  readonly #preparedAt = new Map<string, number>();

  #prepareToEncrypt(roomId: string): void {
    const now = Date.now();
    if (now - (this.#preparedAt.get(roomId) ?? -Infinity) < ENCRYPTION_PREPARATION_INTERVAL_MS)
      return;
    this.#preparedAt.set(roomId, now);
    this.#core.rpc.messages.prepareToEncrypt({ room_id: roomId }).catch((error: unknown) => {
      console.debug('[sable composer] preparing encryption failed', error);
    });
  }

  readonly retrySend = (transactionId: string): void => {
    void this.#core.rpc.messages
      .retrySend({
        room_id: this.#roomId(),
        transaction_id: transactionId,
        thread_root: this.#threadRoot,
      })
      .catch(failed('retry'));
  };

  readonly cancelSend = (transactionId: string): void => {
    void this.#core.rpc.messages
      .cancelSend({
        room_id: this.#roomId(),
        transaction_id: transactionId,
        thread_root: this.#threadRoot,
      })
      .catch(failed('cancel'));
  };

  readonly toggleReaction = (
    eventId: string,
    key: string,
    sourcePack: ImageSourcePackView | null = null
  ): void => {
    void this.react(eventId, key, sourcePack).catch(failed('reaction'));
  };

  /** Like `toggleReaction`, for a caller that reports the failure or acts once it is sent. */
  readonly react = (
    eventId: string,
    key: string,
    sourcePack: ImageSourcePackView | null = null
  ): Promise<void> => this.#toggleReaction(eventId, key, sourcePack);

  readonly quickReact = async (
    targetRoomId: string,
    key: string,
    sourcePack: ImageSourcePackView | null = null
  ): Promise<void> => {
    await this.#beforeSend();
    if (targetRoomId !== this.#roomId()) throw new Error('Room changed while reacting');
    const items = this.#timeline.items;
    for (let index = items.length - 1; index >= 0; index--) {
      const item = items[index];
      if (!item.event_id || !isMessageRow(item) || item.content.kind === 'redacted') continue;
      await this.#toggleReaction(item.event_id, key, sourcePack);
      return;
    }
  };

  async #toggleReaction(
    eventId: string,
    key: string,
    sourcePack: ImageSourcePackView | null
  ): Promise<void> {
    const mine = this.#timeline.items
      .find((item) => item.event_id === eventId)
      ?.reactions.some(
        (reaction) =>
          reaction.key === key && reaction.senders.includes(this.#core.session?.user_id ?? '')
      );
    if (mine && !this.#canRedactOwn()) return;
    await this.#core.rpc.messages.react({
      room_id: this.#roomId(),
      event_id: eventId,
      key,
      source_pack: $state.snapshot(mine ? null : sourcePack),
      shortcode: null,
      thread_root: this.#threadRoot,
      subscription: this.#timeline.subscriptionId,
      persona: $state.snapshot(this.#personaFor(this.#roomId(), '', null).persona),
    });
  }

  readonly votePoll = (eventId: string, answers: string[]): void => {
    void this.#core.rpc.messages
      .votePoll({
        room_id: this.#roomId(),
        event_id: eventId,
        answers: [...answers],
        persona: $state.snapshot(this.#personaFor(this.#roomId(), '', null).persona),
        thread_root: this.#threadRoot,
      })
      .catch(failed('vote'));
  };

  readonly endPoll = (eventId: string): void => {
    void this.#core.rpc.messages
      .endPoll({
        room_id: this.#roomId(),
        event_id: eventId,
        thread_root: this.#threadRoot,
        persona: $state.snapshot(this.#personaFor(this.#roomId(), '', null).persona),
      })
      .catch(failed('end poll'));
  };

  readonly redact = (eventId: string, reason: string | null): void => {
    void this.#core.rpc.messages
      .redact({
        room_id: this.#roomId(),
        event_id: eventId,
        reason,
        thread_root: this.#threadRoot,
      })
      .catch(failed('redaction'));
  };

  readonly reply = (eventId: string, version?: ReplyVersion): void => {
    const target = version?.of ?? eventId;
    const item =
      this.#timeline.items.find((entry) => entry.event_id === target) ??
      this.#timeline.aggregations.find((entry) => entry.event_id === target);
    if (!item) return;

    this.context = {
      kind: 'reply',
      eventId,
      sender: senderDisplayName(item),
      senderId: item.sender ?? undefined,
      silentReply: item.sender === this.#core.session?.user_id || !preferences.mentionInReplies,
      body: version?.body ?? (replyPreviewBody(item.content) || stateEventText(item, t)),
      html: version?.html ?? (item.content.kind === 'message' ? item.content.html : null),
    };
  };

  readonly moveReply = (eventId: string | null): void => {
    if (eventId === null) this.context = null;
    else if (this.context?.kind !== 'reply' || this.context.eventId !== eventId)
      this.reply(eventId);
  };

  readonly setEditPersona = (persona: PersonaView | null): void => {
    const pending = this.context;
    if (pending?.kind !== 'edit') return;
    this.context = {
      ...pending,
      persona: persona ? projectPersona(persona, preferences.personaFallback) : null,
    };
  };

  readonly toggleSilentReply = (): void => {
    const pending = this.context;
    if (pending?.kind !== 'reply') return;
    this.context = { ...pending, silentReply: pending.silentReply !== true };
  };

  readonly edit = (
    eventId: string,
    body: string,
    html: string | null = null,
    mediaCaption = false
  ): void => {
    const item = this.#editTarget(eventId);
    this.forumTitle = item?.forum_title ?? '';
    this.context = {
      kind: 'edit',
      eventId,
      timelineItemId: item?.id,
      body,
      html,
      mediaCaption,
      forumTitle: this.forumTitle,
      persona: item?.per_message_profile ?? null,
    };
  };

  #editTarget(eventId: string, timelineItemId?: string): TimelineItemView | undefined {
    return (
      this.#timeline.items.find(
        (entry) =>
          entry.id === timelineItemId ||
          entry.event_id === eventId ||
          entry.transaction_id === eventId
      ) ?? this.#findItem(eventId)
    );
  }

  #editTimelineItem(item: TimelineItemView, itemId: string): boolean {
    if (item.content.kind === 'message') {
      this.edit(itemId, item.content.body, item.content.html);
      return true;
    }
    if (isMediaCaptionContent(item.content)) {
      this.edit(itemId, item.content.caption ?? '', item.content.html, true);
      return true;
    }
    return false;
  }

  async #sedEdit(targetRoomId: string, sed: SedEdit): Promise<void> {
    const userId = this.#core.session?.user_id;
    const items = this.#timeline.items;
    for (let index = items.length - 1; index >= 0; index -= 1) {
      const item = items[index];
      const itemId = item.event_id ?? item.transaction_id;
      if (!itemId || item.sender !== userId || item.content.kind !== 'message') continue;

      const formatted = formattedForEditing(item.content.html);
      const rich = formatted === null ? null : applySedToHtml(formatted, sed);
      const body = rich?.body ?? applySed(item.content.body, sed);
      if (body === null) break;
      await this.#beforeSend();
      await editMessage(this.#core.rpc, targetRoomId, item.event_id, body, {
        transaction_id: item.event_id ? null : item.transaction_id,
        formatted: rich?.formatted ?? null,
        mentions: [...(rich?.mentions.user_ids ?? [])],
        mentions_room: rich?.mentions.room ?? false,
        kind: editedKind(item),
        thread_root: this.#threadRoot,
        persona: item.per_message_profile ?? null,
        forum_title: item.forum_title ?? '',
      });
      return;
    }
    throw new SlashError('composer.sedNoMatch');
  }

  readonly editLast = (before?: string): void => {
    const userId = this.#core.session?.user_id;
    if (!userId) return;

    const items = this.#timeline.items;
    const end =
      before === undefined
        ? items.length
        : items.findIndex((entry) => entry.event_id === before || entry.transaction_id === before);
    for (let index = end - 1; index >= 0; index -= 1) {
      const item = items[index];
      const itemId = item.event_id ?? item.transaction_id;
      if (!itemId || item.sender !== userId) continue;
      if (this.#editTimelineItem(item, itemId)) return;
    }
  };

  readonly editNext = (after: string): void => {
    const userId = this.#core.session?.user_id;
    if (!userId) return;

    const items = this.#timeline.items;
    const start = items.findIndex(
      (entry) => entry.event_id === after || entry.transaction_id === after
    );
    if (start < 0) return;
    for (let index = start + 1; index < items.length; index += 1) {
      const item = items[index];
      const itemId = item.event_id ?? item.transaction_id;
      if (!itemId || item.sender !== userId) continue;
      if (this.#editTimelineItem(item, itemId)) return;
    }
    this.context = null;
  };

  readonly clearContext = (): void => {
    this.context = null;
  };

  /** Whether the message being edited is edited where it appears, not in the composer. */
  get inlineEdit(): boolean {
    const pending = this.context;
    if (!preferences.inlineEditing || pending?.kind !== 'edit' || pending.mediaCaption) {
      return false;
    }
    return this.#timeline.items.some(
      (entry) =>
        (entry.id === pending.timelineItemId ||
          entry.event_id === pending.eventId ||
          entry.transaction_id === pending.eventId) &&
        entry.content.kind === 'message'
    );
  }

  #inlineDraft: { eventId: string; doc: ProseMirrorNode } | null = null;

  /** Keeps the text typed in an inline editor whose row scrolled out of the list. */
  readonly stashInlineDraft = (eventId: string, doc: ProseMirrorNode): void => {
    this.#inlineDraft = { eventId, doc };
  };

  readonly takeInlineDraft = (eventId: string): ProseMirrorNode | undefined => {
    const draft = this.#inlineDraft;
    this.#inlineDraft = null;
    return draft?.eventId === eventId ? draft.doc : undefined;
  };

  readonly forgetRequestedDetails = (): void => {
    this.#requestedDetails.clear();
  };

  readonly fetchMissingReplyDetails = (): void => {
    const roomId = this.#roomId();

    for (const item of this.#timeline.items) {
      const reply = item.in_reply_to;
      if (!reply || reply.body !== null || reply.fallback !== null) continue;

      const eventId = item.event_id;
      if (eventId === null) continue;
      // Each timeline fills in its own rows, so a message shown again elsewhere asks again.
      const request = `${this.#timeline.subscriptionId ?? ''}:${eventId}`;
      if (this.#requestedDetails.has(request)) continue;

      this.#requestedDetails.add(request);
      void this.#core.rpc.timeline
        .fetchEventDetails({
          room_id: roomId,
          event_id: eventId,
          thread_root: this.#threadRoot,
          subscription: this.#timeline.subscriptionId,
        })
        .catch((error: unknown) => {
          console.debug('[sable room] reply details unavailable', error);
        });
    }
  };

  #replyTarget(): {
    in_reply_to: string | null;
    silent_reply: boolean;
    thread_root: string | null;
  } {
    const reply = this.#consumeReply();
    return {
      in_reply_to: reply?.eventId ?? null,
      silent_reply: reply?.silentReply ?? false,
      thread_root: this.#threadRoot,
    };
  }

  #consumeReply(): ComposerContext | null {
    const reply = this.context?.kind === 'reply' ? this.context : null;
    if (reply !== null) this.context = null;
    return reply;
  }

  #personaFor(
    targetRoomId: string,
    body: string,
    formatted: string | null
  ): { body: string; formatted: string | null; persona: PerMessageProfileView | null } {
    return outgoingPersona(
      this.#personas,
      targetRoomId,
      this.#spaceIds(targetRoomId),
      body,
      formatted
    );
  }
}

function editedKind(edited: TimelineItemView | undefined): MessageKind {
  const content = edited?.content;
  return content?.kind === 'message' ? content.msgtype : 'text';
}
