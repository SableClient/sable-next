<script lang="ts">
  import { memberAvatar } from '../members/members';
  import type { MemberView } from '#src/generated/protocol';
  const MAX_FACES = 6;
  import Avatar from '#lib/ui/primitives/Avatar.svelte';

  interface Props {
    senders: readonly string[];
    members: readonly MemberView[];
  }

  let { senders, members }: Props = $props();

  // Meow is reactors im just being silly, no changing it unless it breaks things
  let meow = $derived(
    senders.map((userId) => ({
      userId,
      avatar: memberAvatar(members, userId),
    }))
  );
  let faces = $derived(meow.slice(0, MAX_FACES));
</script>

{#snippet faceRow()}
  {#each faces as sender (sender.userId)}
    <span class="reaction-face-slot">
      <Avatar class="reaction-face" src={sender.avatar} id={sender.userId} />
    </span>
  {/each}
{/snippet}
{#if meow.length > 0}
  <div class="reaction-face-stack faces" style:--stack-slots={MAX_FACES + 1} role="group">
    {@render faceRow()}
  </div>
{/if}

<style>
  .reaction-face-stack {
    --stack-ring: var(--bg-container);
    --face-size: 1.25rem;
    --stack-min: calc(
      var(--space-050) + var(--stack-slots) * var(--face-size) - (var(--stack-slots) - 1) *
        var(--space-0)
    );

    align-items: center;
    display: inline-flex;
    justify-content: flex-end;
    margin-top: var(--space-050);
    min-inline-size: var(--stack-min);
  }

  .reaction-face-slot,
  .faces {
    align-items: center;
    display: inline-flex;
  }

  .faces {
    padding-inline-start: var(--space-050);
  }

  .faces > :global(* + *) {
    margin-inline-start: calc(-1 * var(--space-150));
  }

  :global(.reaction-face-stack .t-avatar) {
    z-index: var(--z, 0);
  }

  :global(.avatar-root.reaction-face) {
    --avatar-size: var(--face-size);

    background: var(--stack-ring);
    box-shadow: 0 0 0 0.125rem var(--string-ring);
    font-size: var(--font-size-small);
  }
</style>
