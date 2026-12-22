<script lang="ts">
  import { Collapsible } from 'bits-ui';
  import PushPinIcon from 'phosphor-svelte/lib/PushPinIcon';
  import PushPinSlashIcon from 'phosphor-svelte/lib/PushPinSlashIcon';

  import type { TimelineItemView } from '#src/generated/protocol';

  import { i18n } from '#lib/i18n.js';
  import { reactionKey } from '#lib/model/model.js';
  import { preferences } from '#lib/settings/preferences.svelte.js';
  import MediaImage from '#lib/ui/MediaImage.svelte';
  import Tooltip from '#lib/ui/primitives/Tooltip.svelte';

  import EditDiff from '../messages/EditDiff.svelte';
  import EmoteCard from '../messages/EmoteCard.svelte';
  import EventTargetPreview from '../messages/EventTargetPreview.svelte';
  import { isCustomReaction } from '../messages/reaction-emote-label';
  import { redactedLabel } from '../messages/redacted-label';
  import { memberName } from '../members/members.js';
  import StateContentDiff from '../messages/StateContentDiff.svelte';
  import { hasRoomRulesOpener, useRoomRulesOpener } from '../room-rules.svelte.js';
  import StateEventText from './StateEventText.svelte';
  import '#lib/ui/primitives/text-button.css';
  import { stateEventIcon } from './state-event-icon';
  import { reactionSource } from './state-event-text';
  import { isEditEvent, redactionTarget, relationOf } from './timeline-event-index';
  import { useTimelineRoom } from './timeline-room';
  import { formatDate, formatFullTimestamp, formatMessageTimestamp } from '#lib/ui/date-time.js';

  const MAX_PIN_PREVIEWS = 4;

  interface Props {
    item: TimelineItemView;
    unreadCount: number;
    onJumpToEvent?: (eventId: string) => void;
    alignEnd?: boolean;
  }

  let { item, unreadCount, onJumpToEvent, alignEnd = false }: Props = $props();
  const markerId = $props.id();
  const room = useTimelineRoom();
  const roomId = $derived(room.roomId);
  const events = $derived(room.events);
  const members = $derived(room.members);
  const currentUserId = $derived(room.currentUserId);
  const onSenderProfile = $derived(room.callbacks.onSenderProfile);
  const openRules = hasRoomRulesOpener() ? useRoomRulesOpener() : null;
  let peekOpen = $state(false);
  let redactedText = $derived.by(() => {
    const redactor = events?.redactor(item) ?? null;
    return redactedLabel(
      redactor ? memberName(members, redactor) : null,
      item.content.kind === 'redacted' ? item.content.reason : null,
      item.content.kind === 'redacted' && item.content.pruned
    );
  });
  let StateIcon = $derived(stateEventIcon(item));
  let hiddenTarget = $derived.by((): string | null => {
    const content = item.content;
    if (content.kind !== 'hidden_event') return null;
    if (content.event_type === 'm.room.redaction') return redactionTarget(item);
    if (content.event_type === 'm.reaction' || isEditEvent(item)) {
      return relationOf(content.content)?.eventId ?? null;
    }
    return null;
  });
  let reaction = $derived(
    item.content.kind === 'hidden_event' && item.content.event_type === 'm.reaction'
      ? item.content
      : null
  );
  let reactionLabel = $derived(reactionKey(reaction?.content));
  let source = $derived(reactionSource(reaction?.content));
  let customReaction = $derived(source !== null && isCustomReaction(source) ? source : null);
  let customReactionLabel = $derived(
    reactionLabel !== null && !isCustomReaction(reactionLabel)
      ? reactionLabel
      : i18n.t('timeline.customEmote')
  );
  let redactedReaction = $derived(reaction !== null && reactionLabel === null);
  let targetAbove = $derived(preferences.replyPreviewStyle !== 'expanded');
  let pins = $derived.by(() => {
    const content = item.content;
    if (content.kind !== 'state_event' || content.change?.kind !== 'pinned_events') return [];
    return [
      ...content.change.added.map((eventId) => ({ eventId, pinned: true })),
      ...content.change.removed.map((eventId) => ({ eventId, pinned: false })),
    ].slice(0, MAX_PIN_PREVIEWS);
  });
</script>

{#snippet reactionImageContent()}
  {#if customReaction}
    <Tooltip label={customReactionLabel} variant="inline" side="top">
      <MediaImage
        class="state-emote"
        source={customReaction}
        alt={customReactionLabel}
        width={64}
        height={64}
        original
        emoticon
      />
      {#snippet content()}
        {#if customReaction}
          <EmoteCard label={customReactionLabel}>
            <MediaImage source={customReaction} alt="" width={64} height={64} original />
          </EmoteCard>
        {/if}
      {/snippet}
    </Tooltip>
  {/if}
{/snippet}

{#snippet targetDetail(target: string)}
  <div class={['state-detail', { 'target-above': targetAbove }]}>
    {#if isEditEvent(item)}
      <EventTargetPreview
        eventId={target}
        {roomId}
        {events}
        {members}
        {currentUserId}
        reply
        onJump={onJumpToEvent}
      >
        {#snippet body()}<EditDiff {item} {roomId} {events} />{/snippet}
      </EventTargetPreview>
    {:else}
      <EventTargetPreview
        eventId={target}
        {roomId}
        {events}
        {members}
        {currentUserId}
        reply
        onJump={onJumpToEvent}
      />
    {/if}
  </div>
{/snippet}

{#snippet stateGutter()}
  <span class="state-icon" aria-hidden="true"><StateIcon /></span>
{/snippet}

{#snippet stateTime()}
  <Tooltip label={formatFullTimestamp(item.timestamp)}>
    {#snippet trigger({ props })}
      <time {...props} class="state-time" datetime={new Date(item.timestamp).toISOString()}>
        {formatMessageTimestamp(item.timestamp)}
      </time>
    {/snippet}
  </Tooltip>
{/snippet}

{#if item.content.kind === 'membership' || item.content.kind === 'profile_change' || (item.content.kind === 'state_event' && item.content.change !== null)}
  <p class="state">
    {@render stateGutter()}
    <StateEventText {item} {members} {onSenderProfile} />
    {#if openRules && item.content.kind === 'state_event' && item.content.change?.kind === 'room_rules' && !item.content.change.removed}
      <button type="button" class="text-button rules-view" onclick={openRules}>
        {i18n.t('timeline.roomRulesView')}
      </button>
    {/if}
    {@render stateTime()}
  </p>
  {#if pins.length > 0}
    <div class="state-detail">
      {#each pins as pin (pin.eventId)}
        <EventTargetPreview
          eventId={pin.eventId}
          {roomId}
          {events}
          {members}
          {currentUserId}
          icon={pin.pinned ? PushPinIcon : PushPinSlashIcon}
          onJump={onJumpToEvent}
        />
      {/each}
    </div>
  {/if}
{:else if item.content.kind === 'state_event'}
  <p class="state">
    {@render stateGutter()}
    <StateEventText {item} {members} {onSenderProfile} />
    {@render stateTime()}
  </p>
  {#if item.content.content !== null}
    <div class="state-detail state-diff">
      <StateContentDiff before={item.content.prev_content} after={item.content.content} />
    </div>
  {/if}
{:else if item.content.kind === 'redacted' || redactedReaction}
  <p class="state redacted">
    {@render stateGutter()}
    <span class="redacted-label state-text">
      {redactedText}
    </span>
    {@render stateTime()}
  </p>
{:else if hiddenTarget !== null}
  {const centerIcon = $derived(
    preferences.layout !== 'compact' && preferences.replyPreviewStyle === 'compact'
  )}
  <div class={{ 'center-icon': centerIcon }}>
    {#if centerIcon}{@render stateGutter()}{/if}
    {#if targetAbove}{@render targetDetail(hiddenTarget)}{/if}
    <p class="state">
      {#if !centerIcon}{@render stateGutter()}{/if}
      <StateEventText
        {item}
        {members}
        {onSenderProfile}
        reaction={customReaction ? reactionImageContent : undefined}
      />
      {@render stateTime()}
    </p>
    {#if !targetAbove}{@render targetDetail(hiddenTarget)}{/if}
  </div>
{:else if item.content.kind === 'hidden_event'}
  {const raw = $derived(item.content.content)}
  <p class="state">
    {@render stateGutter()}
    <StateEventText {item} {members} {onSenderProfile} />
    {@render stateTime()}
  </p>
  {#if raw !== null}
    <div class="state-detail debug-peek-root">
      <Collapsible.Root bind:open={peekOpen}>
        <Collapsible.Trigger class="text-button debug-peek-trigger">
          {peekOpen ? i18n.t('timeline.hidePeek') : i18n.t('timeline.showPeek')}
        </Collapsible.Trigger>
        <Collapsible.Content>
          <pre class="debug-peek">{JSON.stringify(raw, null, 2)}</pre>
        </Collapsible.Content>
      </Collapsible.Root>
    </div>
  {/if}
{:else if item.content.kind === 'call_invite' || item.content.kind === 'verification_request' || item.content.kind === 'cute' || item.content.kind === 'malformed'}
  <p class={['state', { 'align-end': alignEnd }]}>
    {@render stateGutter()}
    <StateEventText {item} {members} {onSenderProfile} />
    {@render stateTime()}
  </p>
{:else if item.content.kind === 'unsupported'}
  <p class="state">
    {@render stateGutter()}
    <span class="state-text">
      {i18n.t('timeline.unsupported', { description: item.content.description })}
    </span>
    {@render stateTime()}
  </p>
{:else if item.content.kind === 'date_divider'}
  <p class="date-divider"><span>{formatDate(item.content.timestamp)}</span></p>
{:else if item.content.kind === 'timeline_start'}
  <p class="separator">{i18n.t('timeline.start')}</p>
{:else if item.content.kind === 'read_marker'}
  {#if unreadCount > 0}
    <article class="unread" aria-labelledby={markerId}>
      <span id={markerId}>{i18n.t('timeline.unreadCount', { count: unreadCount })}</span>
    </article>
  {:else}
    <article class="read-marker" aria-labelledby={markerId}>
      <span id={markerId}>{i18n.t('timeline.readMarker')}</span>
    </article>
  {/if}
{/if}

<style>
  .separator,
  .unread,
  .date-divider,
  .state {
    margin: 0;
  }

  .separator {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
    padding: var(--space-200);
    text-align: center;
  }

  .state {
    align-items: first baseline;
    color: var(--surface-var-on-container);
    display: flex;
    font-size: var(--font-size-body);
    gap: var(--timeline-row-gap);
    line-height: var(--line-height-body);
    padding: 0;
  }

  .state-icon,
  .state-text,
  .state :global(.state-emote) {
    opacity: var(--opacity-p300);
  }

  .state :global(.state-event-text) {
    color: color-mix(in srgb, currentcolor calc(var(--opacity-p300) * 100%), transparent);
  }

  .state-icon {
    align-items: center;
    align-self: start;
    display: flex;
    flex: 0 0 var(--avatar-size-small);
    justify-content: center;
    translate: 0 var(--space-100);
  }

  .state-icon :global(svg) {
    height: var(--icon-size-small);
    width: var(--icon-size-small);
  }

  .rules-view {
    flex: none;
  }

  .state-time {
    color: var(--surface-var-on-container);
    flex-shrink: 0;
    font-size: var(--font-size-small);
    margin-inline-start: auto;
    white-space: nowrap;
  }

  .state.align-end {
    flex-direction: row-reverse;
  }

  .state.align-end .state-time {
    margin-inline: 0 auto;
  }

  .state :global(.state-event-text),
  .state-text {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .state-detail {
    display: grid;
    gap: var(--space-050);
    margin-inline-start: calc(var(--avatar-size-small) + var(--timeline-row-gap));
    min-width: 0;
    padding-block: var(--space-050);
  }

  .state-diff {
    opacity: var(--opacity-p300);
  }

  .state-detail.target-above,
  .state-detail:has(:global(.target-connected)) {
    padding-block: 0;
  }

  .center-icon {
    column-gap: var(--timeline-row-gap);
    display: grid;
    grid-template-columns: var(--avatar-size-small) minmax(0, 1fr);
  }

  .center-icon > .state-icon {
    align-self: center;
    grid-row: span 2;
    translate: none;
  }

  .center-icon > .state-detail {
    margin-inline-start: 0;
  }

  .state :global(.state-emote) {
    display: inline-block;
    height: 1lh;
    object-fit: contain;
    vertical-align: bottom;
    width: calc(1lh * var(--media-ratio));
  }

  .redacted-label {
    align-items: center;
    border: var(--border-width) dashed var(--surface-var-container-line);
    border-radius: var(--radius-pill);
    display: inline-flex;
    gap: var(--space-100);
    padding: var(--space-050) var(--space-200);
  }

  .debug-peek-root :global(.debug-peek-trigger) {
    color: var(--primary-main);
    font-size: var(--font-size-small);
  }

  .debug-peek {
    background: var(--bg-container);
    border-radius: var(--radius);
    font-size: var(--font-size-small);
    margin: var(--space-100) 0 0;
    max-height: 14rem;
    overflow: auto;
    padding: var(--space-200);
  }

  .date-divider {
    align-items: center;
    color: var(--surface-var-on-container);
    display: flex;
    font-size: var(--font-size-small);
    gap: var(--space-300);
    padding: var(--space-300) 0;
    text-align: center;
  }

  .date-divider::before,
  .date-divider::after {
    border-top: var(--border-width) solid var(--bg-container-line);
    content: '';
    flex: 1;
  }

  .date-divider span {
    font-weight: var(--font-weight-500);
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }

  .unread,
  .read-marker {
    align-items: center;
    display: flex;
    gap: var(--space-200);
    margin: 0;
    padding: var(--space-100) 0;
  }

  .read-marker::before {
    border-top: var(--border-width) solid var(--success-main);
    content: '';
    flex: 1;
  }

  .read-marker span {
    color: var(--success-main);
    font-size: var(--font-size-small);
    font-weight: var(--font-weight-bold);
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }

  .unread::before {
    border-top: calc(var(--border-width) * 2) solid var(--primary-main-line);
    content: '';
    flex: 1;
  }

  .unread span {
    background: var(--primary-container);
    border: var(--border-width) solid var(--primary-container-line);
    border-radius: var(--radius-pill);
    color: var(--primary-on-container);
    font-size: var(--font-size-small);
    font-weight: var(--font-weight-bold);
    letter-spacing: 0.04em;
    padding: var(--space-050) var(--space-200);
  }
</style>
