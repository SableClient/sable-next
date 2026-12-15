<script lang="ts">
  import { useCoreClient } from '#lib/core/context.js';
  import { i18n } from '#lib/i18n.js';

  import { useSenderColors } from './members.js';
  import SenderName from './SenderName.svelte';

  interface Props {
    userId: string;
    name: string;
    onProfile?: (userId: string, anchor: HTMLElement) => void;
  }

  let { userId, name, onProfile }: Props = $props();
  const core = useCoreClient();
  const senderColors = useSenderColors();
  let profile = $derived(core.profile(userId));
  let colors = $derived(senderColors(userId, profile));

  function openProfile(anchor: HTMLElement): void {
    onProfile?.(userId, anchor);
  }
</script>

<SenderName
  displayName={name}
  {colors}
  nameClass="state-subject"
  compact
  profileLabel={i18n.t('timeline.senderProfile', { name })}
  onProfile={onProfile ? openProfile : undefined}
/>
