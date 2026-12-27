<script lang="ts">
  import type { RoomKind } from '#src/generated/protocol';

  import { i18n } from '#lib/i18n.js';

  interface Props {
    kind: RoomKind | null;
  }

  let { kind }: Props = $props();

  const LABELS: Partial<Record<RoomKind, string>> = {
    forum: 'forum.experimentalLabel',
    calendar: 'calendar.label',
    space: 'nav.space',
    voice: 'common.voiceRoom',
  };
  let label = $derived(kind ? LABELS[kind] : undefined);
</script>

{#if label}
  <span class="badge">{i18n.t(label)}</span>
{/if}

<style>
  .badge {
    background: var(--surface-var-container);
    border-radius: var(--radius-pill);
    color: var(--surface-var-on-container);
    flex: none;
    font-size: var(--font-size-small);
    font-weight: var(--font-weight-medium);
    padding: 0 var(--space-150);
  }
</style>
