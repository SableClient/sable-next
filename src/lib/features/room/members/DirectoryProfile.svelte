<script lang="ts">
  import { tick } from 'svelte';
  import { goto } from '$app/navigation';

  import type { UserDirectoryEntryView } from '#src/generated/protocol';

  import { useCoreClient } from '#lib/core/context.js';
  import { afterOverlayPops } from '#lib/platform/overlay-back.svelte.js';
  import type { MatrixLink } from '#lib/rooms/matrix-link.js';
  import { matrixLinkPath } from '#lib/rooms/permalink.js';

  import { MemberProfile } from './member-profile.svelte.js';
  import MentionProfile from './MentionProfile.svelte';

  interface Props {
    entries: readonly UserDirectoryEntryView[];
    inputId: string;
    onLeave: () => void;
  }

  let { entries, inputId, onLeave }: Props = $props();
  const CARD_SPACE = 360;
  const card = new MemberProfile(useCoreClient());
  let listed = $derived(entries.find((entry) => entry.user_id === card.userId) ?? null);

  export function show(userId: string, source: HTMLElement): void {
    source.scrollIntoView({ block: 'nearest' });
    const dialog = source.closest<HTMLElement>('.dialog-content');
    const beside = dialog && window.innerWidth - dialog.getBoundingClientRect().right >= CARD_SPACE;
    void card.show(
      userId,
      beside ? dialog : (source.querySelector<HTMLElement>('.avatar-root') ?? source)
    );
  }

  function leave(): void {
    card.close();
    onLeave();
  }

  async function openMatrixLink(_link: MatrixLink, anchor: HTMLAnchorElement): Promise<void> {
    const target = matrixLinkPath(anchor.href);
    if (target === null) return;
    leave();
    await afterOverlayPops();
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- matrixLinkPath() resolves the route itself
    await goto(target);
  }
</script>

<MentionProfile
  open={card.open}
  onOpenChange={(open: boolean) => {
    if (open) return;
    card.close();
    void tick().then(() => document.getElementById(inputId)?.focus({ preventScroll: true }));
  }}
  userId={card.userId}
  anchor={card.anchor}
  member={null}
  roomId=""
  profile={card.profile}
  {listed}
  failed={card.failed}
  onMatrixLink={(link, anchor) => void openMatrixLink(link, anchor)}
  onLeave={leave}
/>
