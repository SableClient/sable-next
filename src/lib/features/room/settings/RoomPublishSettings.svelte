<script lang="ts">
  import type { RoomPowerLevelsView, RoomListItemView } from '#src/generated/protocol';

  import { useCoreClient } from '#lib/core/context.js';
  import { i18n } from '#lib/i18n.js';
  import SettingsRow from '#lib/ui/primitives/SettingsRow.svelte';
  import Switch from '#lib/ui/primitives/Switch.svelte';
  import { Loader } from '#lib/ui/loader.svelte.js';
  import { toasts } from '#lib/ui/toasts.svelte.js';

  import { canSendState } from './permission-groups';

  const CANONICAL_EVENT_TYPE = 'm.room.canonical_alias';

  interface Props {
    room: RoomListItemView | null;
    levels: RoomPowerLevelsView | null;
    ownPowerLevel: number;
  }

  let { room, levels, ownPowerLevel }: Props = $props();
  const core = useCoreClient();

  let saving = $state(false);

  let roomId = $derived(room?.room_id ?? null);
  let joinable = $derived(
    room?.join_rule === 'public' ||
      room?.join_rule === 'knock' ||
      room?.join_rule === 'knock_restricted'
  );
  let canEdit = $derived(canSendState(levels, ownPowerLevel, CANONICAL_EVENT_TYPE) && joinable);

  const visibility = new Loader(
    () => core.rpc.rooms.directoryVisibility({ room_id: roomId ?? '' }),
    {
      resetOn: () => roomId,
      enabled: () => roomId !== null,
      onError: (error) => {
        console.debug('[sable room] directory visibility unavailable', error);
        toasts.error(i18n.t('errors.actionFailed'));
      },
    }
  );
  let published = $derived(visibility.data);

  async function toggle(next: boolean): Promise<void> {
    const target = roomId;
    if (!target || saving || published === null) return;

    const previous = published;
    visibility.set(next);
    saving = true;
    try {
      await core.rpc.rooms.setDirectoryVisibility({ room_id: target, public: next });
    } catch (error) {
      console.warn('[sable room] directory visibility change failed', error);
      if (target === roomId) visibility.set(previous);
    } finally {
      saving = false;
    }
  }
</script>

{#if published !== null}
  <SettingsRow
    title={i18n.t('room.publishTitle')}
    description={room?.room_kind === 'space'
      ? i18n.t('room.publishSpaceHint')
      : i18n.t('room.publishRoomHint')}
  >
    {#if canEdit}
      <Switch
        label={i18n.t('room.publishTitle')}
        checked={published}
        disabled={saving}
        onCheckedChange={(next: boolean) => {
          void toggle(next);
        }}
      />
    {:else}
      <span class="value">
        {published ? i18n.t('room.publishOn') : i18n.t('room.publishOff')}
      </span>
    {/if}
  </SettingsRow>
{/if}

<style>
  .value {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
  }
</style>
