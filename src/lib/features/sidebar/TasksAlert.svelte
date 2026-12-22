<script lang="ts" module>
  import SpinnerGapIcon from 'phosphor-svelte/lib/SpinnerGapIcon';
  import WarningIcon from 'phosphor-svelte/lib/WarningIcon';
  import { useCoreClient } from '#lib/core/context.js';
  import type { AlertProgress, Priority } from './alerts';

  export function priorityProvider() {
    const core = useCoreClient();
    const failed = $derived(core.tasks.some((task) => task.failure !== null));
    const running = $derived(core.tasks.some((task) => task.failure === null));

    return {
      get priority(): Priority {
        if (failed) {
          return { level: 'warning', icon: WarningIcon };
        } else if (running) {
          return { level: 'task', icon: SpinnerGapIcon };
        } else {
          return null;
        }
      },

      get progress(): AlertProgress | undefined {
        return running ? { value: null } : undefined;
      },

      get tasks() {
        return core.tasks;
      },

      get failed() {
        return failed;
      },

      dismiss() {
        core.rpc.tasks.dismissFailed().catch((error: unknown) => {
          console.warn('[sable tasks] failed tasks not dismissed', error);
        });
      },
    };
  }
</script>

<script lang="ts">
  import { i18n } from '#lib/i18n.js';
  import { joinFailureMessage } from '#lib/rooms/join-errors.js';
  import { useRoomList } from '#lib/rooms/room-list.svelte.js';
  import AlertBanner from '#lib/ui/primitives/AlertBanner.svelte';
  import Button from '#lib/ui/primitives/Button.svelte';
  import type { TaskView } from '#src/generated/protocol';
  import type { PriorityProvider } from './alerts';

  type TasksState = {
    tasks: TaskView[];
    failed: boolean;
    dismiss(): void;
  };

  let { tasks, failed, dismiss }: PriorityProvider<TasksState> = $props();

  const roomList = useRoomList();

  function describe(task: TaskView): { label: string; status: string } {
    switch (task.kind.type) {
      case 'first_sync':
        return {
          label: i18n.t('nav.tasksAlert.firstSync'),
          status:
            task.failure === null
              ? i18n.t('nav.tasksAlert.firstSyncStatus')
              : i18n.t('nav.tasksAlert.failed'),
        };
      case 'join':
        return {
          label: roomList.byId(task.kind.address)?.name ?? task.kind.address,
          status:
            task.failure === null
              ? i18n.t('nav.tasksAlert.joinStatus')
              : joinFailureMessage(task.failure),
        };
    }
  }
</script>

<AlertBanner icon={failed ? WarningIcon : SpinnerGapIcon} tone={failed ? 'warning' : 'neutral'}>
  {#snippet title()}
    {failed ? i18n.t('nav.tasksAlert.failedTitle') : i18n.t('nav.tasksAlert.title')}
  {/snippet}
  {#snippet body()}
    <ul class="tasks">
      {#each tasks as task (task.id)}
        {const { label, status } = $derived(describe(task))}
        <li>
          <span class="label">{label}</span>
          <span class="status">{status}</span>
        </li>
      {/each}
    </ul>
  {/snippet}
  {#snippet actions()}
    {#if failed}
      <Button variant="ghost" size="small" onclick={dismiss}>
        {i18n.t('common.dismiss')}
      </Button>
    {/if}
  {/snippet}
</AlertBanner>

<style>
  .tasks {
    display: flex;
    flex-direction: column;
    gap: var(--space-100);
    list-style: none;
    margin: 0;
    padding: 0;
  }

  .label {
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  .status {
    color: var(--surface-var-on-container);
    display: block;
  }
</style>
