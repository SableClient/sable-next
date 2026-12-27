<script lang="ts">
  import { useCoreClient } from '#lib/core/context.js';
  import { useRoomBanner } from '#lib/features/room/room-banner.svelte.js';
  import { preferences } from '#lib/settings/preferences.svelte.js';
  import MediaImage from '#lib/ui/MediaImage.svelte';

  interface Props {
    roomId: string;
  }

  let { roomId }: Props = $props();

  const core = useCoreClient();

  const banner = useRoomBanner(core, () => roomId);
</script>

{#if banner.url && preferences.showRoomBanners}
  <div class="room-banner-strip" style:height={`${preferences.roomBannerHeight}px`}>
    <MediaImage
      source={banner.url}
      alt=""
      width={1280}
      height={380}
      class="room-banner-strip-image"
    />
  </div>
{/if}

<style>
  .room-banner-strip {
    flex: none;
    overflow: hidden;
  }

  .room-banner-strip :global(.room-banner-strip-image),
  .room-banner-strip :global(img) {
    display: block;
    height: 100%;
    object-fit: cover;
    width: 100%;
  }
</style>
