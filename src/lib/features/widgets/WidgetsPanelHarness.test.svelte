<script lang="ts">
  import TooltipProvider from '#lib/ui/primitives/TooltipProvider.svelte';
  import type { RoomWidget } from './widget-content.js';
  import WidgetsPanel from './WidgetsPanel.svelte';

  let { widgets }: { widgets: RoomWidget[] } = $props();
</script>

<TooltipProvider>
  <div style="display: flex; height: 600px;">
    <WidgetsPanel
      roomId="!room:example.org"
      userId="@kris:example.org"
      displayName="Kris"
      avatarUrl=""
      {widgets}
      onClose={() => {}}
    />
  </div>
</TooltipProvider>
