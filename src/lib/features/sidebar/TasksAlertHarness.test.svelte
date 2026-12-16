<script lang="ts">
  import { untrack } from 'svelte';
  import type { CoreClient } from '#lib/core/client.svelte.js';
  import { useCoreClient } from '#lib/core/context.js';
  import { provideRoomList, RoomList } from '#lib/rooms/room-list.svelte.js';
  import TasksAlert, { priorityProvider } from './TasksAlert.svelte';

  provideRoomList(untrack(() => new RoomList(useCoreClient() as unknown as CoreClient)));
  const provider = priorityProvider();
</script>

{#if provider.priority}
  <TasksAlert {...provider} />
{/if}
