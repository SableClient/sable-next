<script lang="ts">
  import { useCoreClient } from '#lib/core/context.js';
  import { invalidatePacks } from '#lib/emoji/load-packs.js';
  import { Loader } from '#lib/ui/loader.svelte.js';
  import Spinner from '#lib/ui/primitives/Spinner.svelte';

  import ImagePackEditor from './ImagePackEditor.svelte';
  import type { PackDraft } from './pack-content.js';

  const core = useCoreClient();

  const packs = new Loader(() => core.rpc.packs.listAll(), {
    onError: (error) => console.warn('[sable emotes] the personal pack could not be read', error),
  });
  let pack = $derived(packs.data?.find((candidate) => candidate.origin === 'account') ?? null);

  async function apply(draft: PackDraft): Promise<void> {
    await core.rpc.packs.save({
      target: { kind: 'account' },
      draft: $state.snapshot(draft),
    });
    invalidatePacks(core.rpc);
    await packs.load();
  }
</script>

{#if packs.loading}
  <p class="status" role="status"><Spinner small /></p>
{:else}
  <ImagePackEditor {pack} canEdit onApply={apply} />
{/if}

<style>
  .status {
    color: var(--surface-var-on-container);
    margin: 0;
    padding: var(--space-400) 0;
    text-align: center;
  }
</style>
