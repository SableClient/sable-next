<script lang="ts">
  import { on } from 'svelte/events';
  import type { TimelineItemView, MemberView } from '#src/generated/protocol';

  import type { MatrixLink } from '#lib/rooms/matrix-link.js';

  import MediaContent from '#lib/ui/MediaContent.svelte';
  import MediaImage from '#lib/ui/MediaImage.svelte';
  import Button from '#lib/ui/primitives/Button.svelte';
  import Tooltip from '#lib/ui/primitives/Tooltip.svelte';
  import { i18n } from '#lib/i18n.js';
  import ProhibitIcon from 'phosphor-svelte/lib/ProhibitIcon';
  import TrashIcon from 'phosphor-svelte/lib/TrashIcon';

  import { preferences } from '#lib/settings/preferences.svelte.js';

  import { previewableLinks } from '#lib/rooms/link-preview.js';
  import FormattedBody from './FormattedBody.svelte';
  import EmoteCard from './EmoteCard.svelte';
  import LinkEmbed from '../media/embeds/LinkEmbed.svelte';
  import TimelineGallery from '../timeline/TimelineGallery.svelte';
  import { galleryItemId } from '#lib/ui/media/media-items.js';
  import {
    spoilerVisibility,
    spoilerVisibilityKey,
  } from '#lib/ui/media/spoiler-visibility.svelte.js';
  import TimelineLocation from '../timeline/TimelineLocation.svelte';
  import { memberName } from '#lib/rooms/member-identity.js';
  import { redactedLabel } from './redacted-label';
  import TimelineLiveLocation from '../timeline/TimelineLiveLocation.svelte';
  import TimelinePoll from '../timeline/TimelinePoll.svelte';
  import {
    hasRoomMediaPreviews,
    useRoomMediaPreviews,
  } from '../media/room-media-previews.svelte.js';

  const HIDEABLE_MEDIA = ['image', 'video', 'sticker', 'gallery'];
  const roomMedia = hasRoomMediaPreviews() ? useRoomMediaPreviews() : null;

  interface Props {
    item: TimelineItemView;
    canRedactOthers: boolean;
    redactionReason?: string | null;
    redactedBy?: string | null;
    encrypted?: boolean | null;
    senderTimezone?: string | null;
    members?: readonly MemberView[];
    onMatrixLink?: (link: MatrixLink, anchor: HTMLAnchorElement) => void;
    onOpenMedia?: (eventId: string) => void;
    onVotePoll?: (eventId: string, answers: string[]) => void;
    onEndPoll?: (eventId: string) => void;
    onSenderProfile?: (userId: string, anchor: HTMLElement) => void;
  }

  let {
    item,
    canRedactOthers,
    redactionReason = null,
    redactedBy = null,
    encrypted = null,
    senderTimezone = null,
    members = [],
    onMatrixLink,
    onOpenMedia,
    onVotePoll,
    onEndPoll,
    onSenderProfile,
  }: Props = $props();
  let previewLinks = $derived(
    item.content.kind === 'gallery' && item.link_previews_removed !== true
      ? previewableLinks(item.content.html, item.content.body)
      : []
  );
  let spoiler = $derived(
    item.content.kind === 'image' || item.content.kind === 'video' ? item.content.spoiler : null
  );
  let hiddenByPolicy = $derived(
    (roomMedia?.hidden ?? false) && HIDEABLE_MEDIA.includes(item.content.kind)
  );
  let spoilerKey = $derived(
    spoilerVisibilityKey(
      item.event_id ?? item.id,
      'source' in item.content ? item.content.source : null,
      spoiler
    )
  );
  let revealedSpoiler = $state<string | null>(null);
  let imageSpoilerHidden = $derived(spoilerVisibility.get(spoilerKey) ?? spoiler !== null);
  let showCaption = $derived(preferences.captionPosition !== 'hidden');
  let stickerAnchor = $state<HTMLElement | null>(null);
  let stickerHovered = $state(false);

  function dismissStickerTooltip(node: HTMLElement) {
    return on(node, 'keydown', (event) => {
      if (event.key === 'Escape') stickerHovered = false;
    });
  }
</script>

{#if
  ((item.content.kind !== 'image' && spoiler !== null) || hiddenByPolicy) &&
  revealedSpoiler !== spoilerKey
}
  <Button
    class="spoiler-reveal"
    onclick={() => {
      revealedSpoiler = spoilerKey;
    }}
  >
    {spoiler ? `${spoiler} — ` : ''}{i18n.t(
      spoiler === null ? 'timeline.hiddenMedia' : 'timeline.spoilerMedia'
    )}
  </Button>
  {#if
    (item.content.kind === 'video' || item.content.kind === 'image') &&
    showCaption &&
    item.content.html
  }
    <div data-copy-body>
      <FormattedBody html={item.content.html} {senderTimezone} {onMatrixLink} />
    </div>
  {:else if
    (item.content.kind === 'video' || item.content.kind === 'image') &&
    showCaption &&
    item.content.caption
  }
    <p data-copy-body class="body" dir="auto">{item.content.caption}</p>
  {:else if item.content.kind === 'gallery' && showCaption && item.content.body}
    <FormattedBody html={item.content.html} {senderTimezone} {onMatrixLink} />
  {/if}
{:else if item.content.kind === 'redacted'}
  {const reason = $derived(item.content.reason ?? redactionReason)}
  {const name = $derived(redactedBy ? memberName(members, redactedBy) : null)}
  {const label = $derived(redactedLabel(name, reason ?? null, item.content.pruned))}
  {const Icon = $derived(item.content.pruned && !name && !reason ? ProhibitIcon : TrashIcon)}
  {#snippet redactedText(props: Record<string, unknown>)}
    <p {...props} class="redacted">
      <Icon size={14} aria-hidden="true" />
      {label}
    </p>
  {/snippet}
  {#if redactedBy && name !== redactedBy}
    <Tooltip label={redactedBy}>
      {#snippet trigger({ props })}
        {@render redactedText(props)}
      {/snippet}
    </Tooltip>
  {:else}
    {@render redactedText({})}
  {/if}
{:else if item.content.kind === 'sticker'}
  {const sticker = $derived(item.content)}
  <div
    class="sticker"
    role="group"
    aria-label={sticker.body}
    bind:this={stickerAnchor}
    onpointerenter={(event) => (stickerHovered = event.pointerType !== 'touch')}
    onpointerleave={() => (stickerHovered = false)}
    onfocusin={() => (stickerHovered = true)}
    onfocusout={() => (stickerHovered = false)}
    {@attach dismissStickerTooltip}
  >
    <MediaImage
      class="privacy-media"
      autoplay={preferences.autoplayStickers}
      source={sticker.source}
      alt={sticker.body}
      width={304}
      height={304}
      intrinsicWidth={sticker.width}
      intrinsicHeight={sticker.height}
      mime={sticker.mime}
      bind:spoilerHidden={
        () => imageSpoilerHidden, (hidden) => spoilerVisibility.set(spoilerKey, hidden)
      }
      retryable
      onclick={() => item.event_id && onOpenMedia?.(item.event_id)}
    />
  </div>
  {#if stickerHovered && !imageSpoilerHidden}
    <Tooltip label={sticker.body} open customAnchor={stickerAnchor} side="top">
      {#snippet content()}
        <EmoteCard label={sticker.body}>
          <MediaImage
            source={sticker.source}
            alt=""
            width={64}
            height={64}
            mime={sticker.mime}
            original
            autoplay={preferences.autoplayStickers}
          />
        </EmoteCard>
      {/snippet}
    </Tooltip>
  {/if}
  {#if !imageSpoilerHidden && preferences.alwaysShowAltText}
    <p class="body" dir="auto">
      {item.content.body}
    </p>
  {/if}
{:else if item.content.kind === 'image'}
  <div data-copy-body class={['captioned', `caption-${preferences.captionPosition}`]}>
    <MediaImage
      class="image privacy-media"
      source={item.content.source}
      thumbnail={item.content.thumbnail}
      alt={item.content.alt ?? item.content.caption ?? item.content.filename}
      title={item.content.caption ?? item.content.filename}
      width={800}
      height={600}
      intrinsicWidth={item.content.width}
      intrinsicHeight={item.content.height}
      mime={item.content.mime}
      animatedHint={item.content.animated}
      size={item.content.size}
      blurhash={item.content.blurhash}
      spoilerReason={item.content.spoiler}
      bind:spoilerHidden={
        () => imageSpoilerHidden, (hidden) => spoilerVisibility.set(spoilerKey, hidden)
      }
      spoilerName={item.content.filename}
      retryable
      onclick={() => item.event_id && onOpenMedia?.(item.event_id)}
    />
    {#if showCaption && item.content.html}
      <FormattedBody html={item.content.html} {senderTimezone} {onMatrixLink} />
    {:else if showCaption && item.content.caption}
      <p data-copy-body class="body" dir="auto">{item.content.caption}</p>
    {/if}
    {#if
      !imageSpoilerHidden &&
      preferences.alwaysShowAltText &&
      (item.content.alt || !item.content.caption)
    }
      <p class="body" dir="auto">{item.content.alt ?? item.content.filename}</p>
    {/if}
  </div>
{:else if item.content.kind === 'gallery'}
  <TimelineGallery
    items={item.content.items}
    eventId={item.event_id ?? undefined}
    body={item.content.body}
    html={item.content.html}
    {senderTimezone}
    {onMatrixLink}
    onOpen={
      item.event_id
        ? (index) => onOpenMedia?.(galleryItemId(item.event_id ?? '', index))
        : undefined
    }
  />
{:else if item.content.kind === 'location'}
  <TimelineLocation
    body={item.content.body}
    latitude={item.content.latitude}
    longitude={item.content.longitude}
  />
{:else if item.content.kind === 'live_location'}
  <TimelineLiveLocation location={item.content} />
{:else if item.content.kind === 'poll'}
  <TimelinePoll
    poll={item.content.poll}
    eventId={item.event_id}
    canEnd={item.is_own || canRedactOthers}
    {members}
    onVote={onVotePoll}
    onEnd={onEndPoll}
    {onSenderProfile}
  />
{:else if
  item.content.kind === 'video' || item.content.kind === 'audio' || item.content.kind === 'file'
}
  <div data-copy-body class={['captioned', `caption-${preferences.captionPosition}`]}>
    <MediaContent
      class="media privacy-media"
      source={item.content.source}
      mime={item.content.mime}
      filename={item.content.filename}
      kind={item.content.kind}
      width={item.content.kind === 'video' ? item.content.width : null}
      height={item.content.kind === 'video' ? item.content.height : null}
      size={item.content.kind === 'file' ? item.content.size : null}
      blurhash={item.content.kind === 'video' ? item.content.blurhash : null}
      thumbnail={item.content.kind === 'video' ? item.content.thumbnail : null}
      durationMs={item.content.kind === 'audio' ? item.content.duration_ms : null}
      waveform={item.content.kind === 'audio' ? item.content.waveform : null}
      audioMetadata={item.content.kind === 'audio' ? item.content.metadata : null}
      playback={item.content.kind === 'video' ? item.content.playback : null}
      onOpen={item.event_id ? () => onOpenMedia?.(item.event_id ?? '') : undefined}
    />
    {#if showCaption && item.content.html}
      <FormattedBody html={item.content.html} {senderTimezone} {onMatrixLink} />
    {:else if showCaption && item.content.caption}
      <p data-copy-body class="body" dir="auto">{item.content.caption}</p>
    {/if}
  </div>
{/if}
{#if item.content.kind === 'gallery' && item.bundled_link_previews.length > 0}
  {#each item.bundled_link_previews as preview (preview.url)}
    <LinkEmbed url={preview.url} bundled={preview} {encrypted} />
  {/each}
{:else}
  {#each previewLinks as url (url)}
    <LinkEmbed {url} {encrypted} />
  {/each}
{/if}

<style>
  .body {
    line-height: var(--line-height-body);
    margin: 0;
    unicode-bidi: plaintext;
    white-space: pre-wrap;
  }

  .captioned {
    display: flex;
    flex-direction: column;
    gap: var(--space-200);
  }

  .captioned > .body,
  .captioned > :global(.formatted-body) {
    margin-top: 0;
  }

  .caption-above {
    flex-direction: column-reverse;
  }

  .caption-above > :global(.image) {
    margin-top: 0;
  }

  .caption-inline {
    align-items: center;
    flex-flow: row wrap;
  }

  .caption-inline > .body,
  .caption-inline > :global(.formatted-body) {
    flex: 1 1 12rem;
    min-width: 0;
  }

  .redacted {
    align-items: center;
    color: var(--surface-var-on-container);
    display: inline-flex;
    font-size: var(--font-size-small);
    gap: var(--space-100);
    margin: 0;
  }

  :global(.image) {
    border-radius: var(--radius);
    display: block;
    margin-top: var(--space-100);
    max-height: var(--timeline-media-max);
    max-width: 100%;
    width: min(
      var(--timeline-media-fill),
      var(--timeline-media-max),
      var(--media-fit, 100rem),
      max(
        var(--timeline-media-min),
        min(calc(var(--timeline-media-max) * var(--media-ratio)), var(--media-width, 100rem))
      )
    );
  }

  /* Motion is scaled to fit, where a tall still keeps a usable width and is cropped. */
  :global(.image.animated) {
    --media-fit: calc(var(--timeline-media-max) * var(--media-ratio));
  }

  .sticker {
    border-radius: var(--radius);
    display: block;
    margin-top: var(--space-100);
    max-width: 100%;
    width: var(--timeline-sticker-width);
  }

  .sticker + .body {
    margin-top: var(--space-200);
  }

  :global(.media) {
    max-width: 100%;
    width: min(var(--timeline-media-fill), var(--timeline-media-max));
  }

  :global(.media.media-frame-video) {
    contain: inline-size;
    contain-intrinsic-inline-size: var(--timeline-media-max);
    max-height: var(--timeline-media-max);
    width: min(
      var(--timeline-media-fill),
      var(--timeline-media-max),
      calc(var(--timeline-media-max) * var(--media-ratio))
    );
  }
</style>
