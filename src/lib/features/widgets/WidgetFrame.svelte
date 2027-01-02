<script lang="ts">
  import { untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { type Capability, ClientWidgetApi, Widget } from 'matrix-widget-api';

  import { useCoreClient } from '#lib/core/context.js';

  import { SableWidgetDriver } from './widget-driver.js';
  import { startWidgetFeed } from './widget-feed.js';

  interface Props {
    roomId: string;
    widgetId: string;
    url: string;
    name: string;
    media: boolean;
    onCapabilities: (requested: Set<Capability>) => Promise<Set<Capability>>;
  }

  let { roomId, widgetId, url, name, media, onCapabilities }: Props = $props();

  const core = useCoreClient();

  function widget(node: HTMLIFrameElement) {
    const definition = untrack(() => ({
      id: widgetId,
      creatorUserId: core.session?.user_id ?? '',
      type: 'm.custom',
      url,
      waitForIframeLoad: true,
    }));
    const room = untrack(() => roomId);
    const approve = untrack(() => onCapabilities);

    if (!node.contentWindow) return;

    const driver = new SableWidgetDriver(core, room, approve, (permalink) =>
      goto(resolve('/(app)/to/[...permalink]', { permalink }))
    );
    const api = new ClientWidgetApi(new Widget(definition), node, driver);
    api.setViewedRoomId(room);
    core.rpc.session
      .knownRooms()
      .then((roomIds) => driver.noteRooms(roomIds))
      .catch((error: unknown) => {
        console.warn('[sable widgets] listing known rooms failed', error);
      });
    const stopFeed = startWidgetFeed(core, api, driver);

    const onReady = (): void => {
      api.updateVisibility(true).catch((error: unknown) => {
        console.debug('[sable widgets] the widget visibility could not be updated', error);
      });
    };
    api.once('ready', onReady);

    return () => {
      stopFeed();
      api.off('ready', onReady);
      api.stop();
    };
  }
</script>

<iframe
  class="widget-frame"
  title={name}
  src={url}
  allow="
    autoplay;
    clipboard-read;
    clipboard-write;
    compute-pressure;
    encrypted-media;
    fullscreen;
    hid;
    local-network;
    loopback-network;
    screen-wake-lock;
    {media ? 'camera; display-capture; microphone;' : ''}
  "
  sandbox="allow-forms allow-pointer-lock allow-popups allow-popups-to-escape-sandbox allow-presentation allow-same-origin allow-scripts allow-downloads allow-modals"
  {@attach widget}
></iframe>

<style>
  .widget-frame {
    background: var(--surface-container);
    border: 0;
    border-radius: var(--radius);
    display: block;
    height: 100%;
    width: 100%;
  }
</style>
