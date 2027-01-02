<script lang="ts">
  import { i18n } from '#lib/i18n.js';
  import { removeLocalValue } from '#lib/platform/local-json.js';
  import PanelHeaderButton from '#lib/ui/primitives/PanelHeaderButton.svelte';
  import ShieldSlashIcon from 'phosphor-svelte/lib/ShieldSlashIcon';
  import BackIcon from 'phosphor-svelte/lib/CaretLeftIcon';
  import VideoCameraIcon from 'phosphor-svelte/lib/VideoCameraIcon';
  import {
    type CapabilityDecision,
    approveCapabilities,
    widgetPermissionKey,
  } from './capabilities.js';
  import type { RoomWidget } from './widget-content.js';
  import { templateWidgetUrl, type WidgetTemplateVars } from './widget-url.js';
  import WidgetCapabilitiesDialog from './WidgetCapabilitiesDialog.svelte';
  import WidgetFrame from './WidgetFrame.svelte';
  import PanelHeader from '#lib/ui/primitives/PanelHeader.svelte';

  interface Props {
    widget: RoomWidget;
    vars: WidgetTemplateVars;
    onClose: () => void;
  }

  let { widget, vars, onClose }: Props = $props();

  let url = $derived(templateWidgetUrl(widget, vars));

  let permissionKey = $derived(widgetPermissionKey(vars.userId, vars.roomId, widget, url));

  let mediaKey = $state<string | null>(null);
  let media = $derived(mediaKey === permissionKey);

  interface PendingApproval {
    requested: string[];
    settle: (decision: CapabilityDecision) => void;
  }

  let approval = $state.raw<PendingApproval | null>(null);

  function requestCapabilities(requested: Set<string>): Promise<Set<string>> {
    return approveCapabilities(
      permissionKey,
      requested,
      (missing) =>
        new Promise<CapabilityDecision>((settle) => {
          approval = {
            requested: missing,
            settle: (decision) => {
              approval = null;
              settle(decision);
            },
          };
        })
    );
  }

  $effect(() => {
    void permissionKey;
    void media;
    return () => approval?.settle({ approved: [], remember: false });
  });
</script>

<PanelHeader class="widgets-header" title={widget.name}>
  {#snippet prefix()}
    <PanelHeaderButton label={i18n.t('widgets.back')} onclick={onClose}>
      <BackIcon />
    </PanelHeaderButton>
  {/snippet}
  {#snippet suffix()}
    <PanelHeaderButton
      label={i18n.t('widgets.allowMedia')}
      aria-pressed={media}
      onclick={() => {
        mediaKey = media ? null : permissionKey;
      }}
    >
      <VideoCameraIcon />
    </PanelHeaderButton>
    <PanelHeaderButton
      label={i18n.t('widgets.capabilitiesForget')}
      onclick={() => {
        removeLocalValue(permissionKey);
        onClose();
      }}
    >
      <ShieldSlashIcon />
    </PanelHeaderButton>
  {/snippet}
</PanelHeader>
{#key `${permissionKey}:${String(media)}`}
  <WidgetFrame
    roomId={vars.roomId}
    widgetId={widget.id}
    {url}
    name={widget.name}
    {media}
    onCapabilities={requestCapabilities}
  />
{/key}

{#if approval}
  {const pending = $derived(approval)}
  <WidgetCapabilitiesDialog
    open
    widgetName={widget.name}
    requested={pending.requested}
    onDecide={pending.settle}
  />
{/if}
