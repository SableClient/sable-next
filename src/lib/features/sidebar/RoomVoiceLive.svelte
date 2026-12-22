<script lang="ts">
  import { i18n } from '#lib/i18n.js';
  import { useCoreClient } from '#lib/core/context.js';
  import Avatar from '#lib/ui/primitives/Avatar.svelte';
  import StatusBadge from '#lib/ui/primitives/StatusBadge.svelte';
  import { byName, participantKeys } from '#lib/features/call/participant-keys.js';

  const MAX_VOICE_FACES = 3;

  interface Props {
    participants: readonly string[];
    showFaces: boolean;
    showCount: boolean;
  }

  let { participants, showFaces, showCount }: Props = $props();
  const core = useCoreClient();
</script>

<span
  class="voice-live"
  role="img"
  aria-label={i18n.t('nav.voiceLive', { count: participants.length })}
>
  {#if showFaces}
    {const faces = $derived(
      byName(participants, (userId) => core.profile(userId)?.display_name).slice(0, MAX_VOICE_FACES)
    )}
    {const faceKeys = $derived(participantKeys(faces))}
    <span class="voice-faces">
      {#each faces as userId, index (faceKeys[index])}
        {const profile = $derived(core.profile(userId))}
        <Avatar
          class="voice-face"
          src={profile?.avatar_url ?? null}
          name={profile?.display_name ?? userId}
          id={userId}
        />
      {/each}
    </span>
  {/if}
  {#if showCount}
    <StatusBadge label={String(participants.length)} variant="primary" />
  {/if}
</span>

<style>
  .voice-live {
    align-items: center;
    display: flex;
    flex: none;
    gap: var(--space-100);
  }

  .voice-faces {
    display: flex;
  }

  .voice-faces :global(.avatar-root.voice-face) {
    --avatar-size: 1.25rem;

    border: var(--border-width) solid var(--bg-container);
  }

  .voice-faces :global(.avatar-root.voice-face:not(:first-child)) {
    margin-inline-start: calc(-1 * var(--space-150));
  }
</style>
