<script lang="ts">
  import ArticleIcon from 'phosphor-svelte/lib/ArticleIcon';
  import EyeSlashIcon from 'phosphor-svelte/lib/EyeSlashIcon';
  import FileIcon from 'phosphor-svelte/lib/FileIcon';
  import SlidersHorizontalIcon from 'phosphor-svelte/lib/SlidersHorizontalIcon';
  import SubtitlesIcon from 'phosphor-svelte/lib/SubtitlesIcon';
  import SubtitlesSlashIcon from 'phosphor-svelte/lib/SubtitlesSlashIcon';
  import XIcon from 'phosphor-svelte/lib/XIcon';
  import { cubicOut } from 'svelte/easing';
  import { SvelteMap } from 'svelte/reactivity';
  import { scale, slide } from 'svelte/transition';

  import { i18n } from '#lib/i18n.js';
  import { preferences, setPreference } from '#lib/settings/preferences.svelte.js';
  import { type ImageMetadata } from '#lib/settings/definitions.js';
  import { formatByteSize } from '#lib/ui/byte-size.js';
  import { MOTION_MS, motionMs } from '#lib/ui/motion.js';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';
  import Button from '#lib/ui/primitives/Button.svelte';

  import { previewKind, type StagedFile } from '#lib/composer/composer-files.js';
  import { clipPlaysAsGif } from '#lib/composer/gif-outcome.js';
  import StagedAltDialog from './StagedAltDialog.svelte';
  import StagedImageOptions from './StagedImageOptions.svelte';
  import { canStrip } from './strip-metadata';
  import StagedMediaViewer from './StagedMediaViewer.svelte';
  import StagedThumbnail from './StagedThumbnail.svelte';
  import StagedVideoOptions from './StagedVideoOptions.svelte';

  interface Props {
    files: readonly StagedFile[];
    disabled?: boolean;
    onRemove: (id: number) => void;
    onToggleSpoiler: (id: number) => void;
    onSetAlt: (id: number, alt: string) => void;
    onSetMetadata: (id: number, metadata: ImageMetadata) => void;
    onSetGif: (id: number, gif: boolean | undefined) => void;
    onReplace: (id: number, file: File) => void;
  }

  let {
    files,
    disabled = false,
    onRemove,
    onToggleSpoiler,
    onSetAlt,
    onSetMetadata,
    onSetGif,
    onReplace,
  }: Props = $props();

  let viewing = $state<number | null>(null);
  let describing = $state<number | null>(null);
  let described = $derived(files.find((item) => item.id === describing));
  const gifOutcomes = new SvelteMap<File, boolean>();
  const checked = new WeakSet<File>();

  $effect(() => {
    for (const { file } of files) {
      if (previewKind(file) !== 'video' || checked.has(file)) continue;
      checked.add(file);
      clipPlaysAsGif(file).then(
        (gif) => {
          gifOutcomes.set(file, gif);
        },
        (error: unknown) => {
          console.debug('[sable composer] the clip could not be checked for GIF playback', error);
        }
      );
    }
  });
  let media = $derived(files.filter((item) => previewKind(item.file) !== null));
</script>

<div class="attachments" in:slide={{ duration: motionMs(MOTION_MS.quick), easing: cubicOut }}>
  <ul class="staged" aria-label={i18n.t('composer.stagedFiles')}>
    {#each files as item (item.id)}
      {const kind = $derived(previewKind(item.file))}
      {const auto = $derived(gifOutcomes.get(item.file))}
      <li
        class={['staged-item', kind ? 'staged-media' : 'staged-file']}
        in:scale={{ start: 0.9, duration: motionMs(MOTION_MS.quick), easing: cubicOut }}
      >
        {#if kind}
          <StagedThumbnail
            file={item.file}
            {kind}
            spoiler={item.spoiler}
            gif={(item.gif ?? auto) === true}
            onOpen={() => {
              viewing = item.id;
            }}
          />
          <span class="staged-name screen-reader-only">{item.file.name}</span>
          <IconButton
            variant="ghost"
            size="small"
            class={['staged-control staged-spoiler', item.spoiler && 'staged-spoiler-on']}
            {disabled}
            aria-pressed={item.spoiler}
            label={i18n.t('composer.spoilerAttachment', { name: item.file.name })}
            onclick={() => {
              onToggleSpoiler(item.id);
            }}
          >
            <EyeSlashIcon />
          </IconButton>
          {#if kind === 'image'}
            <IconButton
              variant="ghost"
              size="small"
              class={['staged-control staged-alt', item.alt && 'staged-alt-on']}
              {disabled}
              label={i18n.t(item.alt ? 'composer.editImageDescription' : 'composer.describeImage', {
                name: item.file.name,
              })}
              onclick={() => {
                describing = item.id;
              }}
            >
              <ArticleIcon />
            </IconButton>
          {/if}
          {#if kind === 'image' && canStrip(item.file)}
            <StagedImageOptions {item} {onSetMetadata}>
              {#snippet trigger({ props })}
                <IconButton
                  {...props}
                  variant="ghost"
                  size="small"
                  class={[
                    'staged-control staged-options',
                    item.metadata !== preferences.imageMetadata && 'staged-spoiler-on',
                  ]}
                  {disabled}
                  label={i18n.t('composer.imageOptions', { name: item.file.name })}
                >
                  <SlidersHorizontalIcon />
                </IconButton>
              {/snippet}
            </StagedImageOptions>
          {:else if kind === 'video'}
            <StagedVideoOptions {item} {auto} {onSetGif}>
              {#snippet trigger({ props })}
                <IconButton
                  {...props}
                  variant="ghost"
                  size="small"
                  class="staged-control staged-options"
                  {disabled}
                  label={i18n.t('composer.playbackOptions', { name: item.file.name })}
                >
                  <SlidersHorizontalIcon />
                </IconButton>
              {/snippet}
            </StagedVideoOptions>
          {/if}
        {:else}
          <span class="staged-icon" aria-hidden="true"><FileIcon /></span>
          <span class="staged-text">
            <span class="staged-name">{item.file.name}</span>
            <span class="staged-size">{formatByteSize(item.file.size)}</span>
          </span>
        {/if}
        <IconButton
          variant="ghost"
          size="small"
          class="staged-control staged-remove"
          {disabled}
          label={i18n.t('composer.removeAttachment', { name: item.file.name })}
          onmousedown={(event: MouseEvent) => {
            event.preventDefault();
          }}
          onclick={() => {
            onRemove(item.id);
          }}
        >
          <XIcon />
        </IconButton>
      </li>
    {/each}
  </ul>
  {#if files.length === 1}
    <Button
      variant="ghost"
      size="small"
      class="staged-caption"
      {disabled}
      onclick={() => {
        setPreference('sendAttachmentAsCaption', !preferences.sendAttachmentAsCaption);
      }}
    >
      {#if preferences.sendAttachmentAsCaption}
        <SubtitlesIcon />
        {i18n.t('composer.caption')}
      {:else}
        <SubtitlesSlashIcon />
        {i18n.t('composer.separateMessage')}
      {/if}
    </Button>
  {/if}
</div>

{#if viewing !== null}
  <StagedMediaViewer
    files={media}
    selectedId={viewing}
    onClose={() => {
      viewing = null;
    }}
    {onRemove}
    {onToggleSpoiler}
    onDescribe={(id) => {
      describing = id;
    }}
    {onSetMetadata}
    {onSetGif}
    {onReplace}
    autoGif={(file) => gifOutcomes.get(file)}
  />
{/if}

{#if described}
  {#key described.id}
    <StagedAltDialog
      item={described}
      onApply={(alt) => {
        onSetAlt(described.id, alt);
      }}
      onClose={() => {
        describing = null;
      }}
    />
  {/key}
{/if}

<style>
  .attachments {
    align-items: stretch;
    display: flex;
    flex-direction: column;
  }

  .attachments :global(.staged-caption) {
    align-self: start;
    flex: none;
    margin: var(--space-100) var(--space-200) 0;
  }

  .staged {
    display: flex;
    flex: none;
    gap: var(--space-150);
    list-style: none;
    margin: 0;
    min-width: 0;
    overflow: auto hidden;
    overscroll-behavior-x: contain;
    padding: var(--space-200) var(--space-200) 0;
    scroll-padding-inline: var(--space-200);
    scroll-snap-type: x proximity;
    scrollbar-width: thin;
  }

  .staged-item {
    --radius-outer: var(--radii-500);
    --radius-padding: var(--space-100);
    --radius-inner: max(0px, calc(var(--radius-outer) - var(--radius-padding)));

    background: var(--surface-var-container);
    border: var(--border-width) solid var(--surface-var-container-line);
    border-radius: var(--radius-outer);
    color: var(--surface-var-on-container);
    flex: none;
    height: 5.5rem;
    position: relative;
    scroll-snap-align: start;
  }

  .staged-media {
    overflow: hidden;
    width: 5.5rem;
  }

  .staged-file {
    align-content: end;
    display: grid;
    gap: var(--space-100);
    max-width: 12rem;
    min-width: 8.5rem;
    padding: var(--space-200);
  }

  .staged-icon {
    color: var(--surface-var-on-container);
    display: flex;
    inset-block-start: var(--space-200);
    inset-inline-start: var(--space-200);
    position: absolute;
  }

  .staged-icon :global(svg) {
    height: var(--icon-size-medium);
    width: var(--icon-size-medium);
  }

  .staged-text {
    display: grid;
    line-height: 1.2;
    min-width: 0;
  }

  .staged-file .staged-name {
    font-size: var(--font-size-small);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .staged-size {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
    font-variant-numeric: tabular-nums;
  }

  .staged-item :global(.icon-button-small.staged-control) {
    --button-height: var(--size-x500);
    --button-icon-size: var(--size-x50);

    border-radius: var(--radius-inner);
    position: absolute;
  }

  .staged-item :global(.staged-control)::after {
    content: '';
    inset: calc((var(--size-x500) - var(--target-hit)) / 2);
    position: absolute;
  }

  .staged-item :global(.staged-remove) {
    inset-block-start: var(--radius-padding);
    inset-inline-end: var(--radius-padding);
  }

  .staged-item :global(.staged-spoiler) {
    inset-block-end: var(--radius-padding);
    inset-inline-start: var(--radius-padding);
  }

  .staged-item :global(.staged-alt) {
    inset-block-start: var(--radius-padding);
    inset-inline-start: var(--radius-padding);
  }

  .staged-item :global(.staged-options) {
    inset-block-end: var(--radius-padding);
    inset-inline-end: var(--radius-padding);
  }

  .staged-media :global(.staged-control) {
    --button-container: var(--media-scrim);
    --button-container-hover: var(--media-scrim);
    --button-container-active: var(--media-scrim);
    --button-on-container: var(--media-on-scrim);

    backdrop-filter: blur(0.5rem);
  }

  .staged-media :global(.staged-control.staged-alt-on) {
    --button-container: var(--primary-main);
    --button-container-hover: var(--primary-main-hover);
    --button-container-active: var(--primary-main-hover);
    --button-on-container: var(--primary-on-main);
  }

  .staged-media :global(.staged-control.staged-spoiler-on) {
    --button-container: var(--warn-main);
    --button-container-hover: var(--warn-main-hover);
    --button-container-active: var(--warn-main-hover);
    --button-on-container: var(--warn-on-main);
  }
</style>
