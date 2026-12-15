<script lang="ts">
  import { useCoreClient } from '#lib/core/context.js';
  import { UserProfile } from '#lib/profile/user-profile.svelte.js';

  import SenderName from '../members/SenderName.svelte';
  import { useSenderColors } from '../members/members.js';

  interface Props {
    userId: string;
    name: string;
    onProfile?: (userId: string, anchor: HTMLElement) => void;
  }

  let { userId, name, onProfile }: Props = $props();

  const core = useCoreClient();
  const senderColors = useSenderColors();
  const profile = new UserProfile(core, () => userId);
  let colors = $derived(senderColors(userId, profile.current));
</script>

<SenderName
  compact
  displayName={name}
  {colors}
  nameClass="typing-name"
  onProfile={onProfile && ((anchor) => onProfile(userId, anchor))}
/>
