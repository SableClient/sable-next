<script lang="ts">
  import type {
    RoomPermissionsView,
    RoomPowerLevelsView,
    RoomListItemView,
  } from '#src/generated/protocol';
  import PencilIcon from 'phosphor-svelte/lib/PencilIcon';
  import TrashIcon from 'phosphor-svelte/lib/TrashIcon';
  import XIcon from 'phosphor-svelte/lib/XIcon';

  import { useCoreClient } from '#lib/core/context.js';
  import { useRoomList } from '#lib/rooms/room-list.svelte.js';
  import { i18n } from '#lib/i18n.js';
  import Alert from '#lib/ui/primitives/Alert.svelte';
  import Button from '#lib/ui/primitives/Button.svelte';
  import ConfirmDialog from '#lib/ui/primitives/ConfirmDialog.svelte';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';
  import FormField from '#lib/ui/primitives/FormField.svelte';
  import SettingsRow from '#lib/ui/primitives/SettingsRow.svelte';
  import SettingsSection from '#lib/ui/primitives/SettingsSection.svelte';
  import TextInput from '#lib/ui/primitives/TextInput.svelte';

  import { abbreviationHref } from '../abbreviations';
  import { abbreviationsChanged, abbreviationChanges } from '../room-abbreviations.svelte.js';
  import { ancestorSpaceIds } from '#lib/rooms/spaces.js';
  import { canSendState } from './permission-groups';
  import {
    ABBREVIATIONS_EVENT_TYPE,
    abbreviationKey,
    splitTerms,
    upsertAbbreviation,
    type AbbreviationEntry,
  } from './abbreviations';

  import '#lib/ui/primitives/settings-row.css';

  interface Props {
    room: RoomListItemView | null;
    permissions: RoomPermissionsView | null;
    levels: RoomPowerLevelsView | null;
  }

  let { room, permissions, levels }: Props = $props();
  const core = useCoreClient();
  const roomList = useRoomList();

  type InheritedGroup = { spaceId: string; spaceName: string; entries: AbbreviationEntry[] };

  let inheritedGroups = $state.raw<InheritedGroup[]>([]);
  let term = $state('');
  let definition = $state('');
  let cased = $state(false);
  let link = $state('');
  let linkInvalid = $derived(link.trim() !== '' && abbreviationHref(link) === null);
  let editingKey = $state<string | null>(null);
  let duplicate = $derived.by(() => {
    void term;
    void definition;
    return false;
  });
  let pendingRemoval = $state<AbbreviationEntry | null>(null);
  let busy = $state(false);
  let failed = $state(false);
  let inheritedRun = 0;

  let roomId = $derived(room?.room_id ?? null);
  let entries = $derived<AbbreviationEntry[]>(
    roomId === null
      ? []
      : await core.rpc.room_state.abbreviations({ room_id: roomId }).catch((error: unknown) => {
          console.debug('[sable room] abbreviations unavailable', error);
          return [];
        })
  );
  let canEdit = $derived(
    canSendState(levels, permissions?.own_power_level ?? 0, ABBREVIATIONS_EVENT_TYPE)
  );
  let inheritedEntries = $derived(inheritedGroups.flatMap((group) => group.entries));
  let totalCount = $derived(entries.length + inheritedEntries.length);

  $effect(() => {
    void roomId;
    resetForm();
  });

  // Abbreviations inherited from parent spaces are read-only here, like v1:
  // they are defined in the space and apply to every room inside it.
  $effect(() => {
    const target = roomId;
    void roomList.rooms;
    void abbreviationChanges.version;
    if (!target || room?.room_kind === 'space') {
      inheritedGroups = [];
      return;
    }

    const ids = ancestorSpaceIds(roomList.roomSpaces(target));
    const current = ++inheritedRun;
    void Promise.all(
      ids.map(async (spaceId) => {
        let list: AbbreviationEntry[] = [];
        try {
          list = await core.rpc.room_state.abbreviations({ room_id: spaceId });
        } catch (error) {
          console.debug('[sable room] inherited abbreviations unavailable', error);
        }
        const space = roomList.byId(spaceId);
        return { spaceId, spaceName: space?.name ?? spaceId, entries: list };
      })
    ).then((groups) => {
      if (current !== inheritedRun) return;
      inheritedGroups = groups.filter((group) => group.entries.length > 0);
    });
  });

  async function save(next: readonly AbbreviationEntry[]): Promise<boolean> {
    const target = roomId;
    if (!target || busy) return false;

    busy = true;
    failed = false;
    try {
      await core.rpc.room_state.setAbbreviations({
        room_id: target,
        entries: $state.snapshot([...next]),
      });
      entries = [...next];
      abbreviationsChanged();
      return true;
    } catch (error) {
      console.warn('[sable room] abbreviation save failed', error);
      failed = true;
      return false;
    } finally {
      busy = false;
    }
  }

  function resetForm(): void {
    term = '';
    definition = '';
    cased = false;
    link = '';
    editingKey = null;
    duplicate = false;
    failed = false;
  }

  function isEditing(entry: AbbreviationEntry): boolean {
    return editingKey !== null && editingKey === abbreviationKey(entry);
  }

  function draft(): AbbreviationEntry[] | null {
    const nextDefinition = definition.trim();
    if (nextDefinition === '') return null;
    const drafted = splitTerms(term).map((nextTerm) => ({
      term: nextTerm,
      definition: nextDefinition,
      cased,
      link: abbreviationHref(link),
    }));
    const unique = drafted.filter(
      (entry, index) =>
        drafted.findIndex((other) => abbreviationKey(other) === abbreviationKey(entry)) === index
    );
    return unique.length === 0 ? null : unique;
  }

  function isDuplicate(
    ignoringKey: string | null,
    updated: AbbreviationEntry,
    list: readonly AbbreviationEntry[] = entries
  ): boolean {
    const key = abbreviationKey(updated);
    return list.some(
      (entry) => abbreviationKey(entry) !== ignoringKey && abbreviationKey(entry) === key
    );
  }

  // A room term may not shadow an abbreviation inherited from a parent space,
  // so match on the letters alone like v1 does.
  function isInheritedDuplicate(updated: AbbreviationEntry): boolean {
    const letters = updated.term.toLocaleLowerCase();
    return inheritedGroups.some((group) =>
      group.entries.some((entry) => entry.term.toLocaleLowerCase() === letters)
    );
  }

  async function add(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const drafted = draft();
    if (!drafted) return;
    if (drafted.some((updated) => isDuplicate(null, updated) || isInheritedDuplicate(updated))) {
      duplicate = true;
      return;
    }
    const next = drafted.reduce(
      (list, updated) => upsertAbbreviation(list, null, updated),
      entries
    );
    if (await save(next)) resetForm();
  }

  async function applyEdit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const replacing = editingKey;
    const drafted = draft();
    if (replacing === null || !drafted) return;
    if (
      drafted.some((updated) => isDuplicate(replacing, updated) || isInheritedDuplicate(updated))
    ) {
      duplicate = true;
      return;
    }
    const next = drafted.reduce(
      (list, updated, index) => upsertAbbreviation(list, index === 0 ? replacing : null, updated),
      entries
    );
    if (await save(next)) resetForm();
  }

  function startEdit(entry: AbbreviationEntry): void {
    term = entry.term;
    definition = entry.definition;
    cased = entry.cased === true;
    link = entry.link ?? '';
    editingKey = abbreviationKey(entry);
    failed = false;
  }

  function requestRemoval(entry: AbbreviationEntry): void {
    pendingRemoval = entry;
  }

  function confirmRemoval(): void {
    const entry = pendingRemoval;
    pendingRemoval = null;
    if (!entry) return;
    if (isEditing(entry)) resetForm();
    void save(entries.filter((candidate) => abbreviationKey(candidate) !== abbreviationKey(entry)));
  }
</script>

<div class="section">
  {#if canEdit && editingKey === null}
    <SettingsSection
      headingId="room-settings-abbreviations-add"
      title={i18n.t('room.abbreviationsAdd')}
    >
      <form class="settings-form" onsubmit={add}>
        {#if failed}
          <Alert variant="critical" role="alert">{i18n.t('room.abbreviationsFailed')}</Alert>
        {/if}
        {#if duplicate}
          <Alert variant="critical" role="alert">
            {i18n.t('room.abbreviationsDuplicate')}
          </Alert>
        {/if}
        <FormField fieldId="room-abbr-term" label={i18n.t('room.abbreviationsTerm')}>
          <TextInput
            id="room-abbr-term"
            bind:value={term}
            placeholder={i18n.t('room.abbreviationsTermPlaceholder')}
          />
        </FormField>
        <FormField fieldId="room-abbr-definition" label={i18n.t('room.abbreviationsDefinition')}>
          <TextInput
            id="room-abbr-definition"
            bind:value={definition}
            placeholder={i18n.t('room.abbreviationsDefinitionPlaceholder')}
          />
        </FormField>
        <FormField
          fieldId="room-abbr-link"
          label={i18n.t('room.abbreviationsLink')}
          error={linkInvalid ? i18n.t('room.abbreviationsLinkInvalid') : null}
        >
          <TextInput
            id="room-abbr-link"
            type="url"
            bind:value={link}
            placeholder={i18n.t('room.abbreviationsLinkPlaceholder')}
          />
        </FormField>
        <label class="cased-option">
          <input type="checkbox" bind:checked={cased} />
          {i18n.t('room.abbreviationsCased')}
        </label>
        <div class="actions">
          <Button
            type="submit"
            loading={busy}
            disabled={term.trim() === '' || definition.trim() === '' || linkInvalid}
          >
            {i18n.t('room.abbreviationsAdd')}
          </Button>
        </div>
      </form>
    </SettingsSection>
  {/if}

  <SettingsSection
    headingId="room-settings-abbreviations"
    title={totalCount > 0
      ? i18n.t('room.abbreviationsCount', { count: totalCount })
      : i18n.t('room.settingsAbbreviations')}
    description={i18n.t('room.abbreviationsHint')}
  >
    {#if entries.length > 0 || inheritedGroups.length > 0}
      <ul class="settings-rows">
        {#each entries as entry (abbreviationKey(entry))}
          {#if isEditing(entry)}
            <SettingsRow class="editing">
              {#snippet copy()}
                <form class="inline-editor" onsubmit={applyEdit}>
                  {#if failed}
                    <Alert variant="critical" role="alert">
                      {i18n.t('room.abbreviationsFailed')}
                    </Alert>
                  {/if}
                  {#if duplicate}
                    <Alert variant="critical" role="alert">
                      {i18n.t('room.abbreviationsDuplicate')}
                    </Alert>
                  {/if}
                  <FormField fieldId="room-abbr-edit-term" label={i18n.t('room.abbreviationsTerm')}>
                    <TextInput
                      id="room-abbr-edit-term"
                      bind:value={term}
                      placeholder={i18n.t('room.abbreviationsTermPlaceholder')}
                    />
                  </FormField>
                  <FormField
                    fieldId="room-abbr-edit-definition"
                    label={i18n.t('room.abbreviationsDefinition')}
                  >
                    <TextInput
                      id="room-abbr-edit-definition"
                      bind:value={definition}
                      placeholder={i18n.t('room.abbreviationsDefinitionPlaceholder')}
                    />
                  </FormField>
                  <FormField
                    fieldId="room-abbr-edit-link"
                    label={i18n.t('room.abbreviationsLink')}
                    error={linkInvalid ? i18n.t('room.abbreviationsLinkInvalid') : null}
                  >
                    <TextInput
                      id="room-abbr-edit-link"
                      type="url"
                      bind:value={link}
                      placeholder={i18n.t('room.abbreviationsLinkPlaceholder')}
                    />
                  </FormField>
                  <label class="cased-option">
                    <input type="checkbox" bind:checked={cased} />
                    {i18n.t('room.abbreviationsCased')}
                  </label>
                  <div class="actions">
                    <Button
                      type="submit"
                      loading={busy}
                      disabled={term.trim() === '' || definition.trim() === '' || linkInvalid}
                    >
                      {i18n.t('room.abbreviationsSave')}
                    </Button>
                  </div>
                </form>
              {/snippet}
              {#if canEdit}
                <IconButton
                  variant="subtle"
                  size="small"
                  label={i18n.t('common.cancel')}
                  disabled={busy}
                  onclick={resetForm}
                >
                  <XIcon />
                </IconButton>
              {/if}
            </SettingsRow>
          {:else}
            <SettingsRow
              title={entry.term}
              description={entry.definition}
              badge={entry.cased ? i18n.t('room.abbreviationsCased') : undefined}
            >
              {#if canEdit}
                <IconButton
                  variant="subtle"
                  size="small"
                  label={i18n.t('room.abbreviationsEdit', { term: entry.term })}
                  disabled={busy}
                  onclick={() => startEdit(entry)}
                >
                  <PencilIcon />
                </IconButton>
                <IconButton
                  variant="subtle"
                  size="small"
                  label={i18n.t('room.abbreviationsRemove', { term: entry.term })}
                  disabled={busy}
                  onclick={() => requestRemoval(entry)}
                >
                  <TrashIcon />
                </IconButton>
              {/if}
            </SettingsRow>
          {/if}
        {/each}
        {#each inheritedGroups as group (group.spaceId)}
          {#each group.entries as entry (`${group.spaceId}:${entry.term}`)}
            <SettingsRow
              title={entry.term}
              description={entry.definition}
              badge={i18n.t('room.abbreviationsSpaceTag', { space: group.spaceName })}
            />
          {/each}
        {/each}
      </ul>
    {:else}
      <p class="settings-note settings-form">
        {i18n.t(canEdit ? 'room.abbreviationsEmptyForm' : 'room.abbreviationsEmpty')}
      </p>
    {/if}
  </SettingsSection>
</div>

<ConfirmDialog
  open={pendingRemoval !== null}
  onOpenChange={(next: boolean) => {
    if (!next && busy === false) pendingRemoval = null;
  }}
  title={i18n.t('room.abbreviationsRemoveConfirm', { term: pendingRemoval?.term ?? '' })}
  confirmLabel={i18n.t('common.remove')}
  {busy}
  onConfirm={confirmRemoval}
/>

<style>
  .section {
    display: grid;
    gap: var(--space-600);
  }

  .section :global(.setting-row.editing) {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
  }

  .inline-editor {
    display: grid;
    gap: var(--space-400);
    min-width: 0;
  }

  .cased-option {
    align-items: center;
    display: flex;
    gap: var(--space-200);
  }

  .actions {
    display: flex;
    gap: var(--space-200);
    justify-content: flex-end;
  }
</style>
