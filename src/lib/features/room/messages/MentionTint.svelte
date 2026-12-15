<script lang="ts">
  import { useCoreClient } from '#lib/core/context.js';
  import { UserProfile } from '#lib/profile/user-profile.svelte.js';

  import { useSenderColors } from '../members/members.js';
  import '../members/sender-identity.css';

  interface Props {
    anchor: HTMLAnchorElement;
    userId: string;
  }

  let { anchor, userId }: Props = $props();

  const core = useCoreClient();
  const senderColors = useSenderColors();
  const profile = new UserProfile(core, () => userId);
  let colors = $derived(senderColors(userId, profile.current));

  $effect(() => {
    anchor.classList.add('mention-name');
    anchor.classList.toggle('tinted', colors.tinted);
    anchor.style.color = colors.tinted ? 'var(--ink)' : colors.nameColor;
    anchor.style.setProperty('--name-color-on-light', colors.nameColorLight);
    anchor.style.setProperty('--name-color-on-dark', colors.nameColorDark);
    return () => {
      anchor.classList.remove('mention-name', 'tinted');
      anchor.style.removeProperty('color');
      anchor.style.removeProperty('--name-color-on-light');
      anchor.style.removeProperty('--name-color-on-dark');
    };
  });
</script>
