<script lang="ts">
  import { panelIn, panelOut, usePanelStage } from '#lib/ui/motion.js';
  import XIcon from 'phosphor-svelte/lib/XIcon';

  import { i18n } from '#lib/i18n.js';
  import PanelHeader from '#lib/ui/primitives/PanelHeader.svelte';
  import PanelHeaderButton from '#lib/ui/primitives/PanelHeaderButton.svelte';
  import ResizeHandle from '#lib/ui/primitives/ResizeHandle.svelte';
  import { PanelWidth, remFromPixels } from '#lib/ui/panel-width.svelte.js';

  import type { RoomWidget } from './widget-content.js';
  import type { WidgetTemplateVars } from './widget-url.js';
  import WidgetList from './WidgetList.svelte';
  import WidgetView from './WidgetView.svelte';

  interface Props {
    roomId: string;
    widgets: readonly RoomWidget[];
    userId: string;
    displayName: string;
    avatarUrl: string;
    canManage?: boolean;
    modal?: boolean;
    onClose: () => void;
    onAdd?: (name: string, url: string) => Promise<void>;
    onRemove?: (widgetId: string) => void;
  }

  let {
    roomId,
    widgets,
    userId,
    displayName,
    avatarUrl,
    canManage = false,
    modal = false,
    onClose,
    onAdd,
    onRemove,
  }: Props = $props();
  const stage = usePanelStage();

  const panelWidth = new PanelWidth('sable-widgets-panel-width', 22, 18, 48);
  panelWidth.restore();
  let activeId = $state<string | null>(null);

  let activeWidget = $derived(widgets.find((widget) => widget.id === activeId) ?? null);
  let vars = $derived<WidgetTemplateVars>({ roomId, userId, displayName, avatarUrl });
</script>

<aside
  in:panelIn|global={{ modal, stage }}
  out:panelOut|global={{ modal, stage }}
  class={['widgets-panel', { modal }]}
  aria-label={i18n.t('widgets.label')}
  data-focus-region="panel"
  style:width={modal ? null : `${panelWidth.width}rem`}
>
  {#if !modal}
    <ResizeHandle
      value={panelWidth.width}
      min={panelWidth.min}
      max={panelWidth.max}
      label={i18n.t('widgets.resize')}
      grow="left"
      step={1}
      fromPixels={remFromPixels}
      onResize={(next) => panelWidth.resize(next)}
      onCommit={() => panelWidth.commit()}
    />
  {/if}

  {#if activeWidget}
    <WidgetView
      widget={activeWidget}
      {vars}
      onClose={() => {
        activeId = null;
      }}
    />
  {:else}
    <PanelHeader class="widgets-header" title={i18n.t('widgets.title')}>
      {#snippet suffix()}
        <PanelHeaderButton label={i18n.t('widgets.close')} onclick={onClose}>
          <XIcon />
        </PanelHeaderButton>
      {/snippet}
    </PanelHeader>
    <WidgetList
      {roomId}
      {widgets}
      {canManage}
      onOpen={(id) => (activeId = id)}
      {onAdd}
      {onRemove}
    />
  {/if}
</aside>

<style>
  .widgets-panel {
    --ghost-hover: var(--bg-container-hover);
    --ghost-active: var(--bg-container-active);

    background: var(--bg-container);
    box-sizing: border-box;
    color: var(--bg-on-container);
    display: grid;
    grid-template-rows: auto minmax(0, 1fr) auto;
    height: 100%;
    min-height: 0;
    overflow-x: hidden;
    position: relative;
    width: 100%;
  }

  .widgets-panel:not(.modal) {
    border-inline-start: var(--border-width) solid var(--surface-container-line);
    flex: 0 0 auto;
  }

  .widgets-panel :global(.resize-handle) {
    inset-inline-start: -0.25rem;
    z-index: 1;
  }
</style>
