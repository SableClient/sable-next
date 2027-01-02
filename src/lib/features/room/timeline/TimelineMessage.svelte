<script lang="ts">
  import type { ReplyView } from '#src/generated/protocol';
  import BookmarkSimpleIcon from 'phosphor-svelte/lib/BookmarkSimpleIcon';
  import CheckIcon from 'phosphor-svelte/lib/CheckIcon';
  import ClockIcon from 'phosphor-svelte/lib/ClockIcon';

  import './timeline-highlight.css';
  import { mediaProgress } from '#lib/ui/media-progress.svelte.js';
  import { senderDisplayColors } from '../members/members.js';
  import LinkEmbed from '../media/embeds/LinkEmbed.svelte';
  import { isMediaCaptionContent } from '../messages/media-caption.js';
  import { i18n } from '#lib/i18n.js';
  import { preferences } from '#lib/settings/preferences.svelte.js';
  import Skeleton from '#lib/ui/primitives/Skeleton.svelte';
  import Tooltip from '#lib/ui/primitives/Tooltip.svelte';
  import { nameColorOnDark, nameColorOnLight } from '#lib/ui/primitives/readable-color.js';

  import FormattedBody from '../messages/FormattedBody.svelte';
  import MessageBody from '../messages/MessageBody.svelte';
  import MessageReactions from '../messages/MessageReactions.svelte';
  import MessageActions from '../messages/MessageActions.svelte';
  import RevealedRedaction from '../messages/RevealedRedaction.svelte';
  import { revealState } from '../messages/revealed-redactions.svelte.js';

  import '#lib/ui/primitives/menu.css';
  import ReadReceiptStack from './ReadReceiptStack.svelte';
  import { receiptReserve } from './receipt-reserve';
  import SenderName from '../members/SenderName.svelte';
  import RoleTagIcon from '../members/RoleTagIcon.svelte';
  import ForwardedLine from '../messages/ForwardedLine.svelte';
  import '#lib/ui/sender-identity.css';
  import { formatFullTimestamp, formatMessageTimestamp, formatTime } from '#lib/ui/date-time.js';

  import { MessageLinkPreviews } from './message-link-previews.svelte';
  import { messageSummary } from './message-summary.js';
  import { MessageSender } from './message-sender.svelte';
  import { MessageTransfer } from './message-transfer.svelte';
  import { TimelineRow, type TimelineItemProps } from './timeline-row.svelte';
  import { useTimelineRoom } from './timeline-room';
  import TimelineReplyPreview from './TimelineReplyPreview.svelte';
  import TimelineSendFailure from './TimelineSendFailure.svelte';
  import TimelineSwipeAction from './TimelineSwipeAction.svelte';
  import TimelineThreadSummary from './TimelineThreadSummary.svelte';
  import TimelineTransfer from './TimelineTransfer.svelte';
  import UndecryptableNotice from './UndecryptableNotice.svelte';
  import MessageShieldNotice from './MessageCryptoStatus.svelte';
  import MessageSharedBy from './MessageSharedBy.svelte';
  import TimelineSenderAvatar from './TimelineSenderAvatar.svelte';

  let {
    item,
    collapsed,
    replyPersona = null,
    threadPersona = null,
    highlighted = false,
    selected = false,
    editing = false,
    editor,
    layout: layoutOverride,
    preview = false,
    loadPreviewProfile = false,
    timeAction,
    headerAction,
    alignOwn: alignOwnOverride,
    onJumpToEvent,
    placeholder = false,
    placeholderCharacters = 35,
    overrideCosmetics = null,
  }: TimelineItemProps = $props();

  const labelId = $props.id();
  const room = useTimelineRoom();
  const roomId = $derived(room.roomId);
  const currentUserId = $derived(room.currentUserId);
  const canRedactOthers = $derived(room.canRedactOthers);
  const encrypted = $derived(room.encrypted);
  const members = $derived(room.members);
  const events = $derived(room.events);
  const layout = $derived(layoutOverride ?? preferences.layout);
  const alignOwn = $derived(alignOwnOverride ?? preferences.alignOwnMessages);
  const avatarsInHeaders = $derived(preferences.avatarsInMessageHeaders);
  const onMatrixLink = $derived(room.callbacks.onMatrixLink);
  const onSenderProfile = $derived(room.callbacks.onSenderProfile);
  const onToggleReaction = $derived(room.callbacks.onToggleReaction);
  const onOpenThread = $derived(room.callbacks.onOpenThread);
  const onOpenMedia = $derived(room.callbacks.onOpenMedia);
  const onVotePoll = $derived(room.callbacks.onVotePoll);
  const onEndPoll = $derived(room.callbacks.onEndPoll);
  const onRetrySend = $derived(room.callbacks.onRetrySend);
  const onCancelSend = $derived(room.callbacks.onCancelSend);
  const reveal = $derived(revealState(roomId, item.event_id));
  const ownBubble = $derived(layout === 'bubble' && item.is_own && alignOwn);

  const linkPreviews = new MessageLinkPreviews(() => item);
  const row = new TimelineRow(() => ({
    item,
    preview,
    loadPreviewProfile,
    selected,
    editing,
    overrideCosmetics,
    replySender,
    hasLinkPreviews: linkPreviews.any,
    linkPreviews: linkPreviews.shown,
  }));

  let defaultEmoteSize = $derived(preferences.timelineEmoteSize === 'default');
  let timelineEmoteSize = $derived(defaultEmoteSize ? '1lh' : `${preferences.timelineEmoteSize}px`);
  const sender = new MessageSender(() => ({
    item,
    members,
    profile: row.profile,
    cosmetics: row.senderCosmetics,
    onSenderProfile,
    onMentionUser: room.callbacks.onMentionUser,
  }));
  let replyTarget = $derived(
    item.in_reply_to ? (events?.get(item.in_reply_to.event_id) ?? null) : null
  );
  let replySender = $derived(item.in_reply_to?.sender ?? replyTarget?.sender ?? null);
  let shieldShown = $derived(
    item.shield !== null && (item.shield.critical || !preferences.hideMessageShields)
  );
  let summary = $derived(
    messageSummary(
      {
        item,
        linkPreviewTitles: linkPreviews.shown.map(
          (preview) => preview.title ?? preview.site_name ?? preview.url
        ),
        shieldShown,
      },
      i18n.t
    )
  );
  let emote = $derived(item.content.kind === 'message' && item.content.msgtype === 'emote');
  let notice = $derived(item.content.kind === 'message' && item.content.msgtype === 'notice');
  let jumbo = $derived(item.content.kind === 'message' ? (item.content.jumbo ?? null) : null);
  const saving = mediaProgress(row.core, () => row.actionExecutor.savingSource);
  const transfer = new MessageTransfer(() => ({
    item,
    pending: row.pending,
    savingPercent: saving.percent,
    savingSlow: row.actionExecutor.savingSlow,
    onCancel: cancelSend,
  }));

  let editable = $derived(
    !item.forwarded &&
      item.is_own &&
      (item.content.kind === 'message' || isMediaCaptionContent(item.content))
  );
  let emoteColors = $derived(
    item.forwarded ? senderDisplayColors(sender.emoteSender ?? '', null) : row.senderColors
  );
  let senderRoleIcon = $derived(row.senderRole?.icon ?? null);

  let threadSummary = $derived(item.thread_summary);
  let threadTarget = $derived(
    threadSummary ? (item.thread_root ?? item.event_id) : item.thread_root
  );
  let receiptReaders = $derived(item.read_by.filter((readerId) => readerId !== currentUserId));
  let showReceiptBadge = $derived(
    !preferences.hideReadReceipts &&
      preferences.readReceiptPlacement === 'message' &&
      receiptReaders.length > 0
  );
  let nonTextContent = $derived(item.content.kind !== 'message');
  let receiptWidth = $state(0);
  let receiptsInline = $derived(
    (!nonTextContent || item.content.kind === 'redacted') &&
      item.reactions.length === 0 &&
      !threadSummary &&
      !item.thread_root &&
      !linkPreviews.any &&
      transfer.upload === null &&
      row.stalled === null
  );

  let receiptsVisible = $derived(showReceiptBadge && (row.actionable || preview));
  let trailingReceiptBadge = $derived(receiptsVisible && !receiptsInline);
  let inlineReceipts = $derived(receiptsVisible && receiptsInline);

  function cancelSend(): void {
    if (item.transaction_id) onCancelSend?.(item.transaction_id);
  }

  function openSenderProfile(event: MouseEvent & { currentTarget: HTMLButtonElement }): void {
    sender.openProfile(event.currentTarget);
  }
</script>

{#snippet receiptSlot()}
  <span
    class="receipt-slot"
    bind:borderBoxSize={
      null, (box: ResizeObserverSize[]) => (receiptWidth = box[0]?.inlineSize ?? 0)
    }
  >
    <ReadReceiptStack
      readers={receiptReaders}
      timestamps={item.read_timestamps}
      {members}
      expanded={row.dialogs.isOpen(item, 'receipts')}
      onProfile={onSenderProfile}
      onOpen={() => {
        row.dialogs.open(item, { kind: 'receipts' });
      }}
    />
  </span>
{/snippet}

{#snippet reactions()}
  <MessageReactions
    reactions={item.reactions}
    eventId={item.event_id}
    {currentUserId}
    {members}
    {roomId}
    actionable={row.actionable}
    onReact={row.actions.onReact}
    {onToggleReaction}
    onViewReactions={(key: string) => {
      row.dialogs.open(item, { kind: 'reactions', active: key });
    }}
  />
{/snippet}

{#snippet inlineReceiptSlot()}
  {#if inlineReceipts}
    <span class="receipt-space" aria-hidden="true"></span>
    {@render receiptSlot()}
  {/if}
{/snippet}

{#snippet replyPreview(reply: ReplyView)}
  <TimelineReplyPreview
    labelId={`${labelId}-reply`}
    {reply}
    target={replyTarget}
    sender={replySender}
    persona={replyPersona}
    profile={row.replyProfile}
    {currentUserId}
    {members}
    {onJumpToEvent}
  />
{/snippet}

{#snippet senderAvatar(size: 'tiny' | 'small')}
  <TimelineSenderAvatar
    src={sender.avatar}
    id={sender.tint ? null : item.sender}
    name={sender.name}
    {size}
    onOpenProfile={item.sender && onSenderProfile ? sender.openProfile : undefined}
  />
{/snippet}

{#snippet actions()}
  {#if row.showActions}
    <MessageActions
      onPickerOpenChange={row.pinActions}
      onOverflowOpenChange={row.pinActions}
      {...row.actions}
    />
  {/if}
  {#if
    !row.actionable &&
    !row.canCancelSend &&
    editable &&
    item.transaction_id &&
    row.engagement.engaged
  }
    <MessageActions {roomId} onEdit={row.actions.onEdit} />
  {/if}
{/snippet}

{#snippet pendingStatus()}
  <span class="send-status" role="status">
    <ClockIcon aria-hidden="true" />
    <span class="screen-reader-only">
      {row.sendStatus === 'retrying' ? i18n.t('timeline.retrying') : i18n.t('timeline.sending')}
    </span>
  </span>
{/snippet}

{#snippet bookmarkMark()}
  <span class="bookmark-mark">
    <BookmarkSimpleIcon weight="fill" aria-label={i18n.t('timeline.bookmarked')} />
  </span>
{/snippet}

{#snippet messageTime(format: (timestamp: number) => string)}
  {#if row.pending}
    {@render pendingStatus()}
  {:else}
    <Tooltip>
      {#snippet content()}{formatFullTimestamp(item.timestamp)}{/snippet}
      {#snippet trigger({ props })}
        <time {...props} datetime={new Date(item.timestamp).toISOString()}>
          {format(item.timestamp)}
          {#if row.sendStatus === 'sent'}
            <span class="send-status"><CheckIcon aria-label={i18n.t('timeline.sent')} /></span>
          {/if}
          {#if row.bookmarked}
            {@render bookmarkMark()}
          {/if}
        </time>
      {/snippet}
    </Tooltip>
  {/if}
{/snippet}

{#if placeholder}
  <article
    class={['message', 'placeholder-message', `layout-${layout}`, { collapsed }]}
    aria-hidden="true"
  >
    {#if layout === 'compact'}
      <div class="compact-gutter">
        <time><Skeleton class="placeholder-time" /></time>
        <Skeleton class="compact-name placeholder-name" />
      </div>
    {:else if !collapsed}
      <Skeleton class="avatar-root avatar-small message-avatar placeholder-avatar" />
    {/if}
    <div class="message-content">
      {#if !collapsed && layout !== 'compact'}
        <header>
          <Skeleton class="sender placeholder-name" />
          <div class="message-details">
            <time><Skeleton class="placeholder-time" /></time>
          </div>
        </header>
      {/if}
      {#if placeholderCharacters > 0}
        <div class="formatted-body placeholder-body">
          <span class="placeholder-copy">{'x'.repeat(placeholderCharacters)}</span>
        </div>
      {/if}
    </div>
  </article>
{:else}
  <article
    class={[
      'message',
      `layout-${layout}`,
      {
        collapsed,
        editing,
        highlighted,
        selecting: row.selecting,
        'multi-selected': row.multiSelected,
        pressed: row.press.pressing,
        'has-connected-reply':
          item.in_reply_to !== null && preferences.replyPreviewStyle === 'connected',
        persona: sender.tint,
        own: item.is_own,
        'align-own': alignOwn,
        'mention-silent': preferences.highlightMentions && item.mention === 'silent',
        'mention-loud': preferences.highlightMentions && item.mention === 'loud',
        'menu-open': row.actionsPinned || row.menu.isOpen(item.id),
      },
    ]}
    data-sable="message"
    data-copy-sender={sender.name}
    data-copy-time={item.timestamp}
    data-selected={selected ? 'true' : undefined}
    data-multi-selected={row.multiSelected ? 'true' : undefined}
    aria-labelledby={`${labelId}-sender ${item.in_reply_to ? `${labelId}-reply ` : ''}${labelId}-body ${labelId}-time`}
    aria-describedby={summary === '' ? undefined : `${labelId}-summary`}
    style:--pmp-on-light={nameColorOnLight(sender.tint?.color_on_light) ?? undefined}
    style:--pmp-on-dark={nameColorOnDark(sender.tint?.color_on_dark) ?? undefined}
    style:--sender-name-color={row.senderColors.nameColor}
    style:--name-color-on-light={row.senderColors.nameColorLight ?? undefined}
    style:--name-color-on-dark={row.senderColors.nameColorDark ?? undefined}
    style:--timeline-emote-size={timelineEmoteSize}
    style:--timeline-emote-align={defaultEmoteSize ? 'bottom' : undefined}
    style:transform={
      row.swipe.offset === 0
        ? undefined
        : `translateX(calc(${String(-row.swipe.offset)}px * var(--inline-sign)))`
    }
    style:transition={row.swipe.dragging ? 'none' : undefined}
    onpointerdown={row.pointerDown}
    onpointermove={row.press.move}
    onpointerup={row.pointerUp}
    onpointercancel={row.pointerCancel}
    onpointerenter={row.engagement.engage}
    onpointerleave={row.engagement.disengage}
    onfocusin={row.engagement.engage}
    onfocusout={row.engagement.disengage}
    oncontextmenu={row.openContextMenu}
    {@attach row.attach}
  >
    <span hidden id={`${labelId}-sender`}>{sender.name}</span>
    <span hidden id={`${labelId}-time`}>
      {row.pending ? i18n.t('timeline.sending') : formatMessageTimestamp(item.timestamp)}
    </span>
    {#if summary !== ''}
      <span hidden id={`${labelId}-summary`}>{summary}</span>
    {/if}
    {#if row.selecting && row.actionable}
      <button
        type="button"
        class={['select-toggle', { checked: row.multiSelected }]}
        role="checkbox"
        aria-checked={row.multiSelected}
        aria-label={i18n.t(
          row.multiSelected ? 'timeline.deselectMessageFrom' : 'timeline.selectMessageFrom',
          { sender: sender.name }
        )}
      >
        <span class="select-box" aria-hidden="true">
          {#if row.multiSelected}<CheckIcon weight="bold" />{/if}
        </span>
      </button>
    {/if}
    {#if row.swipeIndicator}
      <TimelineSwipeAction
        offset={row.swipe.offset}
        armed={row.swipe.action !== 'none'}
        gesture={row.swipeIndicator}
      />
    {/if}
    {#if layout !== 'compact' && !collapsed}
      {#if !ownBubble}
        {@render senderAvatar('small')}
      {/if}
      {@render actions()}
    {:else if layout !== 'compact' && row.pending}
      <span class="collapsed-pending">{@render pendingStatus()}</span>
    {:else if layout !== 'compact' && preferences.showAllTimestamps}
      <span class="collapsed-pending collapsed-time">{@render messageTime(formatTime)}</span>
    {:else if layout !== 'compact' && row.bookmarked}
      <span class="collapsed-pending collapsed-time">{@render bookmarkMark()}</span>
    {/if}
    <div
      class="message-content"
      style:--receipt-reserve={trailingReceiptBadge ? `${String(receiptWidth)}px` : undefined}
    >
      {#if layout === 'compact'}
        <div class="compact-gutter">
          {@render messageTime(formatTime)}
          <div class="compact-user">
            {#if avatarsInHeaders}
              {@render senderAvatar('tiny')}
            {/if}
            <SenderName
              displayName={sender.name}
              colors={row.senderColors}
              pronouns={sender.pronouns}
              nameClass="compact-name"
              onMention={sender.nameAction === 'mention' ? sender.mention : undefined}
              onProfile={sender.nameAction === 'profile' ? sender.openProfile : undefined}
              compact={layout === 'compact'}
            />
          </div>
        </div>
      {/if}
      {#if
        item.in_reply_to && (preferences.replyPreviewStyle === 'connected' || layout === 'compact')
      }
        {@render replyPreview(item.in_reply_to)}
      {/if}
      {#if !collapsed && layout !== 'compact'}
        <header>
          {#if !emote && !(ownBubble && !sender.persona)}
            <SenderName
              displayName={sender.name}
              accountName={sender.persona ? sender.accountName : undefined}
              colors={row.senderColors}
              pronouns={sender.pronouns}
              onMention={sender.nameAction === 'mention' ? sender.mention : undefined}
              onProfile={sender.nameAction === 'profile' ? sender.openProfile : undefined}
              onViaProfile={sender.openAccountProfile}
            />
            {#if senderRoleIcon}
              {#if preferences.showRoleTooltip && row.senderRole?.name}
                <Tooltip label={row.senderRole.name}>
                  {#snippet trigger({ props })}
                    <span {...props} class="sender-role">
                      <RoleTagIcon icon={senderRoleIcon} />
                    </span>
                  {/snippet}
                </Tooltip>
              {:else}
                <RoleTagIcon icon={senderRoleIcon} />
              {/if}
            {/if}
          {/if}
          <div class="message-details">
            {#if item.sender}
              <button
                class="via via-hidden"
                type="button"
                aria-label={i18n.t('timeline.senderProfile', { name: item.sender })}
                onclick={openSenderProfile}
              >
                {item.sender}
              </button>
            {/if}
            {#if timeAction}
              <button
                class="message-time-action"
                type="button"
                aria-label={timeAction.label}
                onclick={timeAction.run}
              >
                {@render messageTime(formatMessageTimestamp)}
              </button>
            {:else}
              {@render messageTime(formatMessageTimestamp)}
            {/if}
            {@render headerAction?.()}
          </div>
        </header>
      {/if}
      <div class="message-main" data-sable="message-body">
        {#if layout === 'compact' || collapsed}
          {@render actions()}
        {/if}
        {#if
          item.in_reply_to && preferences.replyPreviewStyle !== 'connected' && layout !== 'compact'
        }
          {@render replyPreview(item.in_reply_to)}
        {/if}
        {#if item.forwarded && item.forwarded.content_valid !== false}
          <div>
            <ForwardedLine forwarded={item.forwarded} {roomId} {members} {onJumpToEvent} />
          </div>
        {/if}
        {#if item.content.kind === 'message' && item.content.msgtype === 'emote'}
          <div
            id={`${labelId}-body`}
            data-copy-body
            class={['emote', { 'has-receipts': inlineReceipts }]}
            style:--receipt-reserve={inlineReceipts ? `${String(receiptWidth)}px` : undefined}
            {@attach inlineReceipts ? receiptReserve : undefined}
          >
            *
            <SenderName
              displayName={sender.emoteName}
              colors={emoteColors}
              onMention={sender.emoteNameAction === 'mention' ? sender.mentionEmote : undefined}
              onProfile={sender.emoteNameAction === 'profile' ? sender.openEmoteProfile : undefined}
            />
            <FormattedBody
              html={item.content.html}
              senderTimezone={row.senderTimezone}
              {onMatrixLink}
            />
            {@render inlineReceiptSlot()}
          </div>
        {:else if item.content.kind === 'message' && editor}
          {@render editor()}
        {:else if item.content.kind === 'message'}
          <div
            id={`${labelId}-body`}
            data-copy-body
            class={[
              jumbo === null ? undefined : `jumbo jumbo-${String(jumbo)}`,
              { notice, 'has-edited': item.content.edited, 'has-receipts': inlineReceipts },
            ]}
            style:--receipt-reserve={inlineReceipts ? `${String(receiptWidth)}px` : undefined}
            {@attach inlineReceipts ? receiptReserve : undefined}
          >
            <FormattedBody
              html={item.content.html}
              senderTimezone={row.senderTimezone}
              {onMatrixLink}
            />
            <!-- After the body, where the edit happened. -->
            {@render editedTag(item.content.edited)}
            {@render inlineReceiptSlot()}
          </div>
        {:else if item.content.kind === 'redacted'}
          <div
            id={`${labelId}-body`}
            class={[
              'redacted-row',
              { 'content-bubble': layout === 'bubble', 'has-receipts': inlineReceipts },
            ]}
            style:--receipt-reserve={inlineReceipts ? `${String(receiptWidth)}px` : undefined}
            {@attach inlineReceipts ? receiptReserve : undefined}
          >
            <MessageBody
              {item}
              {canRedactOthers}
              redactionReason={item.event_id ? events?.redactionReason(item.event_id) : null}
              {members}
              redactedBy={events?.redactor(item) ?? item.content.redacted_by ?? null}
            />
            {#if row.actions.onViewRedacted}
              <RevealedRedaction
                {item}
                {reveal}
                onToggle={row.actions.onViewRedacted}
                senderTimezone={row.senderTimezone}
                {members}
                {canRedactOthers}
                {encrypted}
                {onMatrixLink}
                {onOpenMedia}
                {onSenderProfile}
              />
            {/if}
            {@render inlineReceiptSlot()}
          </div>
        {:else if item.content.kind === 'unable_to_decrypt'}
          <UndecryptableNotice
            id={`${labelId}-body`}
            cause={item.content.reason}
            userId={item.sender ?? ''}
            displayName={sender.name}
          />
        {:else}
          <div
            id={`${labelId}-body`}
            class={{ 'content-bubble': layout === 'bubble' && nonTextContent }}
          >
            <MessageBody
              {item}
              senderTimezone={row.senderTimezone}
              {members}
              {canRedactOthers}
              {encrypted}
              {onMatrixLink}
              {onOpenMedia}
              {onVotePoll}
              {onEndPoll}
              {onSenderProfile}
            />
            {#if isMediaCaptionContent(item.content) && item.content.edited}
              <div class="media-edited">{@render editedTag(true)}</div>
            {/if}
          </div>
        {/if}
        {#if !editor}
          {#each linkPreviews.bundled as preview (preview.url)}
            <LinkEmbed url={preview.url} bundled={preview} {encrypted} />
          {/each}
          {#each linkPreviews.urls as url (url)}
            <LinkEmbed {url} {encrypted} />
          {/each}
        {/if}
        {#if threadTarget && onOpenThread}
          {const target = $derived(threadTarget)}
          <TimelineThreadSummary
            summary={threadSummary}
            {roomId}
            rootId={target}
            rootSender={item.sender}
            {members}
            {currentUserId}
            persona={threadPersona}
            {preview}
            onOpen={() => {
              onOpenThread(target);
            }}
          />
        {/if}
        {#if item.reactions.length > 0 && layout === 'bubble' && trailingReceiptBadge}
          <div class="reaction-row">
            {@render reactions()}
            {@render receiptSlot()}
          </div>
        {:else if item.reactions.length > 0}
          {@render reactions()}
        {/if}
        {#if transfer.props}
          <TimelineTransfer {...transfer.props} />
        {/if}
        {#if row.stalled}
          <TimelineSendFailure
            failure={row.stalled}
            transactionId={item.transaction_id}
            {members}
            onRetrySend={(transactionId) => {
              if (row.element?.contains(document.activeElement)) row.element.focus();
              onRetrySend?.(transactionId);
            }}
            {onCancelSend}
          />
        {/if}
        {#if trailingReceiptBadge && layout === 'bubble' && item.reactions.length === 0}
          {@render receiptSlot()}
        {:else if trailingReceiptBadge && layout !== 'bubble'}
          <span class="receipt-tail" aria-hidden="true"></span>
        {/if}
      </div>
      {#if shieldShown || item.shared_by}
        <span class="crypto-indicators">
          {#if item.shield && shieldShown}
            <MessageShieldNotice shield={item.shield} />
          {/if}
          {#if item.shared_by}
            <MessageSharedBy sharedBy={item.shared_by} />
          {/if}
        </span>
      {/if}
      {#if trailingReceiptBadge && layout !== 'bubble'}
        {@render receiptSlot()}
      {/if}
    </div>
  </article>
{/if}

{#snippet editedTag(edited: boolean)}
  {#if edited && row.actions.onEditHistory && !row.selecting}
    <button
      class="edited edited-action"
      type="button"
      aria-label={i18n.t('timeline.editHistory')}
      onclick={row.actions.onEditHistory}
    >
      {i18n.t('timeline.edited')}
    </button>
  {:else if edited}
    <span class="edited">{i18n.t('timeline.edited')}</span>
  {/if}
{/snippet}

<style>
  .placeholder-message {
    pointer-events: none;
  }

  .placeholder-message :global(.skeleton) {
    background: color-mix(in srgb, var(--bg-on-container) 18%, var(--bg-container));
  }

  .placeholder-body {
    line-height: var(--line-height-body);
  }

  .placeholder-copy {
    background: color-mix(in srgb, var(--bg-on-container) 18%, var(--bg-container));
    border-radius: var(--radius);
    box-decoration-break: clone;
    color: transparent;
    overflow-wrap: anywhere;
    user-select: none;
  }

  @media (prefers-reduced-motion: no-preference) {
    :global(html:not([data-reduced-motion='on'])) .placeholder-copy {
      animation: skeleton-pulse 1.8s ease-in-out infinite;
    }
  }

  :global(.skeleton.placeholder-avatar) {
    background: color-mix(in srgb, var(--bg-on-container) 24%, var(--bg-container));
    border-radius: var(--radii-400);
  }

  :global(.skeleton.placeholder-name) {
    height: var(--font-size-body);
    width: 6.5rem;
  }

  :global(.skeleton.placeholder-time) {
    height: var(--font-size-small);
    width: 3rem;
  }

  @media (pointer: coarse) {
    .message {
      touch-action: manipulation;
      -webkit-touch-callout: none;
      user-select: none;
    }

    .message :global(.formatted-body),
    .message :global(pre),
    .message :global(code) {
      user-select: none;
    }
  }

  .message {
    --row-inset-start: var(--page-gutter);

    display: flex;
    gap: var(--timeline-row-gap);
    margin-inline: calc(-1 * var(--page-gutter));
    overflow-wrap: anywhere;
    padding: var(--timeline-row-padding) var(--page-gutter) var(--timeline-row-padding)
      calc(var(--row-inset-start) + var(--selection-gutter));
    position: relative;
  }

  @media (any-pointer: fine) {
    .message {
      user-select: text;
    }
  }

  .message:not(.layout-compact) > :global(.sender-avatar-button),
  .message:not(.layout-compact) > :global(.avatar-root.message-avatar) {
    translate: 0 var(--space-100);
  }

  @media (prefers-reduced-motion: no-preference) {
    .message {
      transition: transform var(--duration-fast) var(--ease-smooth-out);
    }
  }

  .message:focus-within :global(.message-actions) {
    opacity: 1;
    pointer-events: auto;
  }

  .message.mention-silent,
  .message.mention-loud {
    --mention-gutter: calc(var(--space-200) + var(--border-width) * 4);
    --row-inset-start: var(--space-200);

    border-inline-start: calc(var(--border-width) * 4) solid;
    border-radius: 0 var(--radius) var(--radius) 0;
    margin-inline: calc(-1 * var(--mention-gutter)) calc(-1 * var(--space-200));
    padding-inline: calc(var(--row-inset-start) + var(--selection-gutter)) var(--space-200);
  }

  .message.mention-silent {
    background: color-mix(in srgb, var(--sec-container) 25%, transparent);
    border-inline-start-color: var(--sec-container-line);
  }

  .message.mention-loud {
    background: color-mix(in srgb, var(--warn-container) 25%, transparent);
    border-inline-start-color: var(--warn-container-line);
  }

  /* The sheet pairs multi-select with keyboard focus; focus is the half that
     exists today, and it survives on touch where hover does not. */
  .message[data-selected='true'] {
    background: var(--surface-container-active);
    border-radius: var(--radius);
    box-shadow: inset 0 0 0 var(--border-width) var(--surface-container-line);
  }

  .message:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring);
    outline-offset: calc(-1 * var(--focus-ring-offset));
  }

  .message:has(:focus-visible):not(
      [data-selected='true'],
      [data-multi-selected='true'],
      :has(.reply-preview:focus-visible)
    ) {
    background: var(--bg-container-hover);
    border-radius: var(--radius);
    color: var(--bg-on-container);
  }

  .message.collapsed {
    padding-inline-start: calc(
      var(--row-inset-start) + var(--selection-gutter) + var(--avatar-size-small) +
        var(--timeline-row-gap)
    );
    padding-top: 0;
  }

  .collapsed-pending {
    display: flex;
    inset-block-start: 0;
    inset-inline-start: calc(var(--row-inset-start) + var(--selection-gutter));
    justify-content: center;
    position: absolute;
    width: var(--avatar-size-small);
  }

  .send-status {
    color: var(--surface-var-on-container);
    display: inline-flex;
    vertical-align: middle;
  }

  .bookmark-mark {
    color: var(--primary-main);
    display: inline-flex;
    vertical-align: middle;
  }

  .collapsed-time {
    align-items: center;
    color: var(--surface-var-on-container);
    font-size: var(--font-size-x-small);
    font-variant-numeric: tabular-nums;
    height: calc(var(--font-size-editor) * var(--line-height-body));
    inset-inline-start: var(--selection-gutter);
    justify-content: flex-end;
    white-space: nowrap;
    width: calc(
      var(--page-gutter) + var(--avatar-size-small) + var(--timeline-row-gap) - var(--space-100)
    );
  }

  .message.collapsed :global(.message-actions) {
    inset-inline-end: 0;
  }

  .message.highlighted:not(.mention-silent, .mention-loud) {
    border-radius: var(--radius);
  }

  .message.pressed {
    background: var(--bg-container-active);
    border-radius: var(--radius);
    color: var(--bg-on-container);
  }

  /* Glyph sizes for emoji-only messages, deliberately off the type scale. */
  .jumbo {
    --jumbo-size-1: 3rem;
    --jumbo-size-2: 2.4rem;
    --jumbo-size-3: 1.9rem;
    --jumbo-size-4: 1.55rem;
  }

  .jumbo :global([data-emoji]) {
    font-size: inherit;
    line-height: inherit;
    vertical-align: baseline;
  }

  .jumbo :global(.formatted-body img) {
    height: 1em;
    vertical-align: middle;
  }

  .jumbo-1 {
    font-size: var(--jumbo-size-1);
    line-height: 1.15;
  }

  .jumbo-2 {
    font-size: var(--jumbo-size-2);
    line-height: 1.2;
  }

  .jumbo-3 {
    font-size: var(--jumbo-size-3);
    line-height: 1.3;
  }

  .jumbo-4 {
    font-size: var(--jumbo-size-4);
    line-height: 1.35;
  }

  @media (--app-layout) and (any-hover: hover) and (any-pointer: fine) {
    /* Matches the base mention rule's specificity, so the gutter the row's
       negative margin assumes survives. */
    .message.mention-silent,
    .message.mention-loud {
      --row-inset-start: calc(var(--page-gutter) - var(--space-100));

      margin-inline: calc(-1 * var(--page-gutter));
      padding-inline: calc(var(--row-inset-start) + var(--selection-gutter)) var(--page-gutter);
    }

    /* The rule above resets the whole shorthand, and a collapsed row still
       owes the avatar gutter. */
    .message.collapsed.mention-silent,
    .message.collapsed.mention-loud {
      padding-inline-start: calc(
        var(--row-inset-start) + var(--selection-gutter) + var(--avatar-size-small) +
          var(--timeline-row-gap)
      );
    }
  }

  /* Not any-hover: phones report it, and a tap there shows actions that vanish on release. */
  @media (hover: hover) and (pointer: fine) {
    .message:hover,
    .message.menu-open {
      backdrop-filter: var(--message-hover-backdrop, none);
      background-color: var(--message-hover-container, var(--surface-container-hover));
    }

    .message:hover :global(.message-actions) {
      opacity: 1;
      pointer-events: auto;
    }

    .message:hover :global(.via-hidden) {
      opacity: 1;
      pointer-events: auto;
    }
  }

  .message-content {
    display: grid;
    flex: 1;
    grid-template-columns: minmax(0, 1fr) auto;
    min-width: 0;
    position: relative;
  }

  .message-content > header {
    grid-column: 1 / -1;
  }

  .message-main {
    font-size: var(--font-size-editor);
    grid-column: 1;
    min-width: 0;
    position: relative;
  }

  .receipt-slot {
    display: flex;
    user-select: none;
  }

  .message-content > .receipt-slot {
    inset-block-end: 0;
    inset-inline-end: 0;
    position: absolute;
  }

  .has-receipts :global(.formatted-body) {
    display: inline;
  }

  .has-receipts :global(.formatted-body > p:only-child) {
    display: inline;
  }

  /* Chromium skips an isolate when it picks the line direction, so an inline
     body must not be one. */
  .has-receipts,
  .has-edited,
  .emote {
    unicode-bidi: plaintext;
  }

  .has-receipts :global(.formatted-body),
  .has-receipts :global(.formatted-body > p:only-child),
  .has-edited :global(.formatted-body),
  .emote :global(.formatted-body) {
    unicode-bidi: normal;
  }

  .has-receipts .receipt-slot {
    inset-block-end: 0;
    inset-inline-end: 0;
    position: absolute;
  }

  .crypto-indicators {
    align-self: flex-start;
    display: flex;
    gap: var(--space-100);
    margin-inline-start: var(--space-200);
  }

  .crypto-indicators > :global(button) {
    margin-inline-start: 0;
  }

  .message-content:has(> .crypto-indicators) > .receipt-slot {
    inset-inline-end: calc(var(--space-200) + var(--font-size-body));
  }

  .redacted-row {
    align-items: center;
    column-gap: var(--space-200);
    display: flex;
    flex-wrap: wrap;
  }

  .redacted-row > :global(.revealed) {
    flex-basis: 100%;
  }

  .receipt-space {
    display: inline-block;
    inline-size: var(--receipt-reserve);
    user-select: none;
  }

  /* Move the badge, not the text: Firefox left-aligns an RTL line after a <br> on reflow. */
  .has-receipts:global([data-receipt-flip]) .receipt-slot {
    inset-inline: 0 auto;
  }

  .message header {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: 0 var(--space-200);
    min-width: 0;
  }

  .sender-role {
    display: inline-flex;
  }

  .message header :global(.sender-identity) {
    flex: 999 1 6ch;
    max-width: max-content;
  }

  .message header .message-details {
    align-items: center;
    display: flex;
    flex-grow: 1;
    flex-wrap: wrap;
    font-size: var(--font-size-small);
    justify-content: end;
    min-width: 0;
  }

  .persona {
    --ink-on-light: var(--pmp-on-light, var(--sec-on-container));
    --ink-on-dark: var(--pmp-on-dark, var(--sec-on-container));
    --pmp-ink: var(--ink);
  }

  .message.persona :global(.message-avatar) {
    color: var(--pmp-ink);
  }

  .message.persona :global(.message-avatar .avatar-fallback) {
    background: color-mix(in oklab, var(--pmp-ink) 18%, var(--surface-var-container));
  }

  .via {
    background: none;
    border: none;
    cursor: pointer;
    flex-grow: 1;
    letter-spacing: 0.01em;
    max-width: max-content;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    width: 0;
  }

  .via.via-hidden {
    display: none;
  }

  @media (--app-layout) {
    .via.via-hidden {
      display: revert;
      opacity: 0;
    }
  }

  .via:hover {
    text-decoration: underline;
  }

  .emote {
    color: var(--success-main);
    font-style: italic;
    line-height: var(--line-height-body);
  }

  .emote :global(.sender) {
    font-style: normal;
  }

  .message.persona .sender {
    color: var(--pmp-ink);
  }

  .emote :global(.formatted-body) {
    display: inline;
  }

  .has-edited {
    line-height: var(--line-height-body);
  }

  .has-edited :global(.formatted-body),
  .message:not(.layout-bubble)
    .has-edited
    :global(.formatted-body > :is(p, sub[data-md='-#']):last-child) {
    display: inline;
  }

  time,
  .edited {
    color: var(--surface-var-on-container);
  }

  .message-details time {
    flex-shrink: 0;
  }

  .message-time-action,
  .edited-action {
    background: none;
    border: 0;
    cursor: pointer;
    flex: none;
    font: inherit;
    padding: 0;
    white-space: nowrap;
  }

  .message-time-action:hover,
  .edited-action:hover {
    text-decoration: underline;
  }

  @media (pointer: coarse) {
    .edited-action {
      pointer-events: none;
    }
  }

  .edited {
    font-size: var(--font-size-small);
    margin-inline-start: var(--space-100);
  }

  .media-edited .edited {
    margin-inline-start: 0;
  }

  /* `m.notice` is usually a bot, and reads as an aside. */
  .notice {
    color: light-dark(
      color-mix(var(--surface-var-on-container), var(--primary-main) 70%),
      var(--surface-var-on-container)
    );
  }

  .message.has-connected-reply:not(.layout-compact) > :global(.sender-avatar-button),
  .message.has-connected-reply:not(.layout-compact) > :global(.avatar-root.message-avatar) {
    margin-top: var(--space-600);
  }

  @media (prefers-reduced-motion: no-preference) {
    .via {
      transition: background-color var(--motion-fast) var(--motion-easing-standard);
    }

    .via-hidden {
      transition: opacity var(--motion-fast) var(--motion-easing-standard);
    }
  }

  .message.mention-loud :global(a[data-matrix-link]) {
    background: var(--warn-container-active);
    border-color: var(--warn-container-line);
    color: var(--warn-on-container);
  }

  /* Layout modes stay in one block at the end: each overrides a base rule
     above, and a second copy elsewhere would drift out of sync. */
  .message.layout-compact .message-content {
    grid-template-columns: clamp(7.5rem, 20%, 10.625rem) minmax(0, 1fr) auto;
  }

  .message.layout-compact .message-content > :global(.reply-preview) {
    grid-column: 2;
    grid-row: 1;
  }

  .message.layout-compact .message-main {
    grid-column: 2;
    grid-row: 2;
  }

  .message.layout-compact .crypto-indicators {
    grid-column: 3;
    grid-row: 2;
  }

  .message.layout-compact :global(.undecryptable) {
    margin-top: 0;
    padding-block: 0;
  }

  .message.layout-compact :global(.message-actions) {
    inset-inline-end: 0;
  }

  .message.layout-compact.collapsed {
    padding-inline: calc(var(--row-inset-start) + var(--selection-gutter)) var(--page-gutter);
  }

  .compact-gutter {
    align-items: center;
    display: flex;
    gap: var(--space-200);
    grid-column: 1;
    grid-row: 2;
    height: fit-content;
    justify-content: space-between;
    margin-inline-end: var(--space-300);
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
  }

  .message.has-connected-reply .compact-gutter {
    grid-row: 1;
  }

  .message.layout-compact .compact-gutter time {
    color: var(--surface-var-on-container);
    flex: none;
    font-size: var(--font-size-small);
    font-variant-numeric: tabular-nums;
  }

  .compact-user {
    display: flex;
    font-size: inherit;
    gap: var(--space-100);
  }

  .message.layout-bubble .message-main {
    align-items: flex-start;
    display: flex;
    flex-direction: column;
  }

  .message.layout-bubble .message-main > *,
  .message.layout-bubble
    .message-main
    > :global(:where(.reply-preview, .thread-summary, .transfer, .send-failure)) {
    max-width: min(50rem, 100%);
    min-width: 0;
  }

  .message.layout-bubble .content-bubble,
  .message.layout-bubble :global(.formatted-body:not(.emote > *)) {
    background: var(--surface-var-container);
    border: var(--border-width) solid transparent;
    border-radius: var(--radius);
    color: var(--surface-var-on-container);
    max-width: min(50rem, 100%);
    padding: var(--space-200) var(--space-300);
  }

  .message.layout-bubble .content-bubble :global(.formatted-body) {
    background: none;
    border: 0;
    padding: 0;
  }

  .message.layout-bubble .content-bubble :global(.image) {
    margin-top: 0;
  }

  .message.layout-bubble .content-bubble {
    width: var(--timeline-bubble-width);
  }

  .message.layout-bubble.own .content-bubble,
  .message.layout-bubble.own :global(.formatted-body:not(.emote > *)) {
    background: var(--primary-container);
    color: var(--primary-on-container);
  }

  .message.layout-bubble.own .content-bubble :global(.formatted-body) {
    background: none;
  }

  .message.layout-bubble.own.align-own .content-bubble {
    text-align: end;
  }

  .message.layout-bubble.own.align-own .content-bubble :global(:is(.image, .media, .sticker)) {
    margin-inline-start: auto;
  }

  .message.layout-bubble .content-bubble:has(:global(.image, .sticker, .media-frame-video)) {
    width: fit-content;
  }

  .message.layout-bubble .has-edited :global(.formatted-body) {
    display: inline-block;
  }

  .message.layout-bubble .has-receipts {
    align-items: flex-end;
    display: flex;
    flex-wrap: wrap;
    gap: 0 var(--space-100);
  }

  .message.layout-bubble .has-receipts > .receipt-slot {
    flex-basis: 100%;
    justify-content: flex-end;
    margin-block-start: var(--space-100);
    position: static;
  }

  .message.layout-bubble .message-main > .receipt-slot {
    align-self: stretch;
    justify-content: flex-end;
    margin-block-start: var(--space-100);
  }

  .reaction-row {
    align-items: flex-end;
    display: flex;
    gap: var(--space-200);
    justify-content: space-between;
  }

  .message.layout-bubble .has-receipts :global(.formatted-body) {
    display: inline-block;
  }

  .message.layout-bubble .has-receipts:not(.emote) :global(.formatted-body),
  .message.layout-bubble .has-edited :global(.formatted-body) {
    unicode-bidi: plaintext;
  }

  .message.layout-bubble .receipt-space,
  .message.layout-bubble .receipt-tail {
    display: none;
  }

  .message:not(.layout-bubble) .message-main:has(> .receipt-tail) {
    align-items: flex-end;
    display: flex;
    flex-wrap: wrap;
  }

  .message:not(.layout-bubble) .message-main:has(> .receipt-tail) > *,
  .message:not(.layout-bubble)
    .message-main:has(> .receipt-tail)
    > :global(:where(.reply-preview, .thread-summary, .transfer, .send-failure)) {
    flex: 0 0 100%;
    min-width: 0;
  }

  .message:not(.layout-bubble) .message-main:has(> .receipt-tail) > :nth-last-child(2),
  .message:not(.layout-bubble)
    .message-main:has(> .receipt-tail)
    > :global(:where(.reply-preview, .thread-summary, .transfer, .send-failure)):nth-last-child(2) {
    flex: 0 1 auto;
  }

  .message:not(.layout-bubble)
    .message-main:has(> .receipt-tail)
    > :global(.reactions):nth-last-child(2),
  .message:not(.layout-bubble)
    .message-main:has(> .receipt-tail)
    > :nth-last-child(2):has(:global(.media-frame-audio, .poll, .location)) {
    flex-basis: calc(100% - var(--receipt-reserve) - var(--space-200));
    max-width: calc(100% - var(--receipt-reserve) - var(--space-200));
  }

  .message:not(.layout-bubble) .message-main > .receipt-tail {
    block-size: var(--size-x300);
    flex: none;
    inline-size: calc(var(--receipt-reserve) + var(--space-200));
    margin-inline-start: auto;
    user-select: none;
  }

  .message.layout-bubble.own.align-own .has-edited {
    align-items: flex-end;
    display: flex;
    flex-direction: row-reverse;
    gap: var(--space-100);
  }

  .message.layout-bubble.own.align-own .has-edited .edited {
    margin-inline-start: 0;
  }

  .message.layout-bubble.own.align-own .has-receipts {
    flex-direction: row-reverse;
  }

  .message.layout-bubble:not(.own.align-own) .has-receipts:not(.content-bubble),
  .message.layout-bubble:not(.own.align-own) .reaction-row {
    align-self: stretch;
    max-width: none;
  }

  /* The one mode where your own side changes. */
  .message.layout-bubble.own.align-own {
    flex-direction: row-reverse;
  }

  .message.layout-bubble.own.align-own .message-main {
    align-items: flex-end;
  }

  .message.layout-bubble.own.align-own header {
    flex-direction: row-reverse;
  }

  .message.layout-bubble.own.align-own.collapsed {
    padding-inline: calc(var(--row-inset-start) + var(--selection-gutter)) var(--page-gutter);
  }

  @supports not (color: color-mix(in srgb, black, white)) {
    .placeholder-message :global(.skeleton),
    .placeholder-copy,
    :global(.skeleton.placeholder-avatar) {
      background: var(--bg-container-hover);
    }

    .message.mention-silent {
      background: var(--sec-container);
    }

    .message.mention-loud {
      background: var(--warn-container);
    }

    .message.persona :global(.message-avatar .avatar-fallback) {
      background: var(--surface-container);
    }

    .notice {
      color: var(--surface-var-on-container);
    }
  }
</style>
