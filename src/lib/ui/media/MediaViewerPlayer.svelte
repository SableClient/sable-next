<script lang="ts">
  import { i18n } from '#lib/i18n.js';
  import { savesNatively } from '#lib/platform/files.js';
  import { preferences } from '#lib/settings/preferences.svelte.js';
  import { videoPlayback } from '#lib/ui/video-playback.js';
  import type { VideoPlaybackView } from '#src/generated/protocol';

  interface Props {
    kind: 'video' | 'audio';
    url: string;
    label: string;
    fileName: string;
    playback: VideoPlaybackView | null;
  }

  let { kind, url, label, fileName, playback }: Props = $props();
  let video = $derived(videoPlayback(playback, preferences.autoplayGifs));
</script>

{#if kind === 'video'}
  <video
    class="media-player"
    controls
    autoplay={video.autoplay}
    loop={video.loop}
    muted={video.muted}
    playsinline
    controlslist={savesNatively() ? 'nodownload' : undefined}
    src={url}
    aria-label={label || i18n.t('timeline.videoAttachment')}
  >
    {fileName}
  </video>
{:else}
  <audio
    class="media-player"
    controls
    controlslist={savesNatively() ? 'nodownload' : undefined}
    src={url}
    aria-label={label || i18n.t('timeline.audioAttachment')}
  >
    {fileName}
  </audio>
{/if}

<style>
  :global(.stage) .media-player {
    max-height: 100%;
    max-width: 100%;
  }
</style>
