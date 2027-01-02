<script lang="ts">
  import IconContext from 'phosphor-svelte/lib/IconContext';

  import ArrowDownIcon from 'phosphor-svelte/lib/ArrowDownIcon';
  import ArrowRightIcon from 'phosphor-svelte/lib/ArrowRightIcon';
  import ArrowsLeftRightIcon from 'phosphor-svelte/lib/ArrowsLeftRightIcon';
  import ArrowUpIcon from 'phosphor-svelte/lib/ArrowUpIcon';
  import CaretDownIcon from 'phosphor-svelte/lib/CaretDownIcon';
  import DotsSixVerticalIcon from 'phosphor-svelte/lib/DotsSixVerticalIcon';
  import DotsThreeVerticalIcon from 'phosphor-svelte/lib/DotsThreeVerticalIcon';
  import GlobeIcon from 'phosphor-svelte/lib/GlobeIcon';
  import LinkIcon from 'phosphor-svelte/lib/LinkIcon';
  import HouseIcon from 'phosphor-svelte/lib/HouseIcon';
  import PlusIcon from 'phosphor-svelte/lib/PlusIcon';
  import PushPinIcon from 'phosphor-svelte/lib/PushPinIcon';
  import PushPinSlashIcon from 'phosphor-svelte/lib/PushPinSlashIcon';
  import StarFourIcon from 'phosphor-svelte/lib/StarFourIcon';
  import TrashIcon from 'phosphor-svelte/lib/TrashIcon';
  import UsersThreeIcon from 'phosphor-svelte/lib/UsersThreeIcon';

  import { i18n } from '#lib/i18n.js';
  import type { PermalinkFormat } from '#lib/rooms/permalink.js';
  import { whenVisible } from '#lib/ui/when-visible.js';
  import ActionMenu from '#lib/ui/primitives/ActionMenu.svelte';
  import ActionMenuItem from '#lib/ui/primitives/ActionMenuItem.svelte';
  import ActionMenuSeparator from '#lib/ui/primitives/ActionMenuSeparator.svelte';
  import ActionMenuSub from '#lib/ui/primitives/ActionMenuSub.svelte';
  import Avatar from '#lib/ui/primitives/Avatar.svelte';
  import Button from '#lib/ui/primitives/Button.svelte';
  import ConfirmDialog from '#lib/ui/primitives/ConfirmDialog.svelte';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';
  import type { DragList, DropInstruction, DropState } from '#lib/ui/drag-list.js';
  import type {
    HierarchyRoom,
    HierarchyRoomView,
    HierarchySection,
    LobbyAction,
    LobbyDragItem,
  } from './space-hierarchy';
  import { placeholderRows, privateChildIds } from './space-hierarchy';
  import LobbyRoomPlaceholder from './LobbyRoomPlaceholder.svelte';

  interface Props {
    section: HierarchySection;
    closed: boolean;
    joinedIds: ReadonlySet<string>;
    joining: ReadonlySet<string>;
    knocked: ReadonlySet<string>;
    joinErrors: ReadonlyMap<string, string>;
    canManage: boolean;
    canManageOwner: boolean;
    canLeaveParent: (roomId: string) => boolean;
    canDropInto: (source: LobbyDragItem, parentId: string) => boolean;
    label: (child: HierarchyRoomView) => string;
    onToggle: (key: string) => void;
    onVisible: (key: string) => void;
    onOpen: (child: HierarchyRoomView) => void;
    onTopic: (child: HierarchyRoomView) => void;
    onJoin: (
      child: HierarchyRoomView,
      via: readonly string[],
      parentId: string,
      action: LobbyAction
    ) => void;
    onCopyLink: (
      child: HierarchyRoomView,
      parentId: string | null,
      format: PermalinkFormat
    ) => void;
    onRemove: (section: HierarchySection, entry: HierarchyRoom) => void;
    dragList: DragList<LobbyDragItem>;
    onDropRoom: (
      source: LobbyDragItem,
      target: LobbyDragItem,
      instruction: DropInstruction
    ) => void;
    onMove: (section: HierarchySection, roomId: string, delta: number) => void;
    moveTargets: readonly { id: string; name: string }[];
    pinned: boolean;
    joinedSpace: boolean;
    onOpenLobby: (roomId: string) => void;
    onCreateIn: (roomId: string, kind: 'create-room' | 'create-space') => void;
    onTogglePin: (roomId: string) => void;
    onSetSuggested: (parentId: string, roomId: string, suggested: boolean) => void;
    onRetry: (levelId: string) => void;
    onMoveSubspace: (section: HierarchySection, delta: number) => void;
    onRemoveSubspace: (section: HierarchySection) => void;
    onMoveTo: (section: HierarchySection, entry: HierarchyRoom, target: string) => void;
  }

  let {
    section,
    closed,
    joinedIds,
    joining,
    knocked,
    joinErrors,
    canManage,
    canManageOwner,
    canLeaveParent,
    canDropInto,
    label,
    onToggle,
    onVisible,
    onOpen,
    onTopic,
    onJoin,
    onCopyLink,
    onRemove,
    dragList,
    onDropRoom,
    onMove,
    moveTargets,
    pinned,
    joinedSpace,
    onOpenLobby,
    onCreateIn,
    onTogglePin,
    onSetSuggested,
    onRetry,
    onMoveSubspace,
    onRemoveSubspace,
    onMoveTo,
  }: Props = $props();
  let otherTargets = $derived(moveTargets.filter((target) => target.id !== section.parent_id));
  let pendingSubspaceRemoval = $state(false);

  let dragging = $state<string | null>(null);
  let dropState = $state<DropState<LobbyDragItem> | null>(null);
  let headerDrop = $state(false);
  let parentId = $derived(section.parent_id);
  let privateIds = $derived(privateChildIds(section.siblings));
  let unloaded = $derived(section.space !== null && !section.loaded && !section.failed);

  function dropTarget(roomId: string | null) {
    return dragList.dropTarget(
      { parentId, roomId },
      {
        accepts: (source) => canDropInto(source, parentId),
        onState: (next) => {
          if (roomId === null) headerDrop = next !== null;
          else dropState = next;
        },
        onDrop: onDropRoom,
      }
    );
  }

  let pendingRemoval = $state<{ room: HierarchyRoom; label: string } | null>(null);

  function removeEntry(entry: HierarchyRoom): void {
    pendingRemoval = { room: entry, label: label(entry.room) };
  }

  function confirmRemoval(): void {
    const pending = pendingRemoval;
    pendingRemoval = null;
    if (pending) onRemove(section, pending.room);
  }
</script>

<div
  class="section"
  {@attach 
    unloaded && !closed
      ? whenVisible(() => {
          onVisible(section.key);
        })
      : undefined
  }
>
  <div
    class={['section-header', { 'drop-into': headerDrop }]}
    {@attach canManage ? dropTarget(null) : undefined}
  >
    <Button
      variant="ghost"
      class="section-toggle"
      aria-expanded={!closed}
      onclick={() => {
        onToggle(section.key);
      }}
    >
      {#if section.space}
        <Avatar
          id={section.space.room_id}
          src={section.space.avatar_url}
          name={label(section.space)}
          size="small"
        />
        <span class="section-name">{label(section.space)}</span>
        {#if section.suggested}<span class="badge">{i18n.t('room.lobbySuggested')}</span>{/if}
      {:else}
        <span class="section-name">{i18n.t('nav.rooms')}</span>
      {/if}
      <span class={['caret', { closed }]} aria-hidden="true"><CaretDownIcon /></span>
    </Button>
    {#if section.space}
      {const sectionSpace = $derived(section.space)}
      {const ownerId = $derived(section.owner_id)}
      {const spaceAction = $derived(joinedSpace || ownerId === null ? null : section.space_action)}
      {#if spaceAction && ownerId !== null}
        <Button
          size="small"
          class="section-join"
          disabled={knocked.has(sectionSpace.room_id)}
          loading={joining.has(sectionSpace.room_id)}
          onclick={() => {
            onJoin(sectionSpace, [], ownerId, spaceAction);
          }}
        >
          <PlusIcon size={14} />{i18n.t(
            knocked.has(sectionSpace.room_id)
              ? 'room.lobbyKnockSent'
              : spaceAction === 'knock'
                ? 'common.askToJoin'
                : 'common.join'
          )}
        </Button>
      {/if}
      {#if joinErrors.has(sectionSpace.room_id)}
        <span class="room-error" role="alert">{joinErrors.get(sectionSpace.room_id)}</span>
      {/if}
      <ActionMenu label={i18n.t('room.menuLabel')}>
        {#snippet trigger({ props })}
          <IconButton
            {...props}
            variant="ghost"
            size="small"
            class="room-menu-trigger selection-open"
            label={i18n.t('room.menuLabel')}
          >
            <DotsThreeVerticalIcon />
          </IconButton>
        {/snippet}
        <IconContext values={{ 'aria-hidden': 'true' }}>
          <ActionMenuItem
            onSelect={() => {
              onOpenLobby(sectionSpace.room_id);
            }}
          >
            <HouseIcon size={16} />{i18n.t('room.lobbyOpenSubspace')}
          </ActionMenuItem>
          <ActionMenuItem onSelect={() => onCopyLink(sectionSpace, ownerId, 'matrix')}>
            <LinkIcon size={16} />
            {i18n.t('timeline.copyMatrixLink')}
          </ActionMenuItem>
          <ActionMenuItem onSelect={() => onCopyLink(sectionSpace, ownerId, 'external')}>
            <GlobeIcon size={16} />
            {i18n.t('timeline.copyExternalLink')}
          </ActionMenuItem>
          {#if joinedSpace}
            <ActionMenuItem
              onSelect={() => {
                onTogglePin(sectionSpace.room_id);
              }}
            >
              {#if pinned}
                <PushPinSlashIcon size={16} />{i18n.t('nav.unpinFromSidebar')}
              {:else}
                <PushPinIcon size={16} />{i18n.t('nav.pinToSidebar')}
              {/if}
            </ActionMenuItem>
          {/if}
          {#if (canManage && joinedSpace) || canManageOwner}
            <ActionMenuSeparator />
          {/if}
          {#if canManage && joinedSpace}
            <ActionMenuItem
              onSelect={() => {
                onCreateIn(sectionSpace.room_id, 'create-room');
              }}
            >
              <PlusIcon size={16} />{i18n.t('nav.createRoomInSpace')}
            </ActionMenuItem>
            <ActionMenuItem
              onSelect={() => {
                onCreateIn(sectionSpace.room_id, 'create-space');
              }}
            >
              <UsersThreeIcon size={16} />{i18n.t('nav.createSubspace')}
            </ActionMenuItem>
          {/if}
          {#if canManageOwner && section.owner_id !== null}
            {const ownerId = $derived(section.owner_id)}
            <ActionMenuItem
              onSelect={() => {
                onSetSuggested(ownerId, sectionSpace.room_id, !section.suggested);
              }}
            >
              <StarFourIcon size={16} />{i18n.t(
                section.suggested ? 'room.lobbyUnmarkSuggested' : 'room.lobbyMarkSuggested'
              )}
            </ActionMenuItem>
            <ActionMenuItem
              onSelect={() => {
                onMoveSubspace(section, -1);
              }}
            >
              <ArrowUpIcon size={16} />{i18n.t('room.menuMoveUp')}
            </ActionMenuItem>
            <ActionMenuItem
              onSelect={() => {
                onMoveSubspace(section, 1);
              }}
            >
              <ArrowDownIcon size={16} />{i18n.t('room.menuMoveDown')}
            </ActionMenuItem>
            <ActionMenuItem
              destructive
              onSelect={() => {
                pendingSubspaceRemoval = true;
              }}
            >
              <TrashIcon size={16} />{i18n.t('common.remove')}
            </ActionMenuItem>
          {/if}
        </IconContext>
      </ActionMenu>
    {/if}
  </div>

  {#if !closed}
    <div class="category">
      <ul class="rooms">
        {#each section.rooms as entry (entry.key)}
          {const child = $derived(entry.room)}
          {const roomId = $derived(child.room_id)}
          {const joined = $derived(joinedIds.has(child.room_id))}
          {const action = $derived(entry.action)}
          {const editable = $derived(canManage && !privateIds.has(roomId))}
          <li
            class={[
              'room',
              {
                dragging: dragging === child.room_id,
                'drop-above':
                  dropState?.item.roomId === child.room_id && dropState.instruction === 'above',
                'drop-below':
                  dropState?.item.roomId === child.room_id && dropState.instruction === 'below',
              },
            ]}
            {@attach 
              editable
                ? dragList.draggable({ parentId, roomId }, (next) => {
                    dragging = next?.roomId ?? null;
                  })
                : undefined
            }
            {@attach editable ? dropTarget(roomId) : undefined}
          >
            {#if editable}
              <span class="drag-handle" aria-hidden="true"><DotsSixVerticalIcon /></span>
            {/if}
            <span class="room-avatar">
              <Avatar
                id={child.room_id}
                src={child.avatar_url}
                name={label(child)}
                openable={true}
                size="small"
              />
            </span>
            <div class="room-text">
              <span class="room-name">
                <span class="room-label">{label(child)}</span>
              </span>
              <span class="room-meta">
                {#if entry.suggested}<span class="badge">{i18n.t('room.lobbySuggested')}</span>{/if}
                {#if child.num_joined_members !== null}
                  <span class="members">
                    {i18n.t('room.lobbyMembers', { count: child.num_joined_members })}
                  </span>
                {/if}
                {#if child.topic}
                  {#if child.num_joined_members !== null}
                    <span class="divider" aria-hidden="true">|</span>
                  {/if}<button
                    type="button"
                    class="room-topic"
                    onclick={() => {
                      onTopic(child);
                    }}
                  >
                    {child.topic}
                  </button>
                {/if}
              </span>
              {#if joinErrors.has(child.room_id)}
                <span class="room-error" role="alert">{joinErrors.get(child.room_id)}</span>
              {/if}
            </div>
            <div class="room-actions">
              {#if joined}
                <IconButton
                  variant="ghost"
                  size="small"
                  label={i18n.t('room.lobbyOpen')}
                  onclick={() => {
                    onOpen(child);
                  }}
                >
                  <ArrowRightIcon class="mirror-rtl" />
                </IconButton>
              {:else if action}
                <Button
                  size="small"
                  disabled={knocked.has(child.room_id)}
                  loading={joining.has(child.room_id)}
                  onclick={() => {
                    onJoin(child, entry.via, section.parent_id, action);
                  }}
                >
                  <PlusIcon size={14} />{i18n.t(
                    knocked.has(child.room_id)
                      ? 'room.lobbyKnockSent'
                      : action === 'knock'
                        ? 'common.askToJoin'
                        : 'common.join'
                  )}
                </Button>
              {/if}
              <ActionMenu label={i18n.t('room.menuLabel')}>
                {#snippet trigger({ props })}
                  <IconButton
                    {...props}
                    variant="ghost"
                    size="small"
                    class="room-menu-trigger selection-open"
                    label={i18n.t('room.menuLabel')}
                  >
                    <DotsThreeVerticalIcon />
                  </IconButton>
                {/snippet}
                <IconContext values={{ 'aria-hidden': 'true' }}>
                  <ActionMenuItem onSelect={() => onCopyLink(child, parentId, 'matrix')}>
                    <LinkIcon size={16} />
                    {i18n.t('timeline.copyMatrixLink')}
                  </ActionMenuItem>
                  <ActionMenuItem onSelect={() => onCopyLink(child, parentId, 'external')}>
                    <GlobeIcon size={16} />
                    {i18n.t('timeline.copyExternalLink')}
                  </ActionMenuItem>
                  {#if editable}
                    <ActionMenuItem
                      onSelect={() => {
                        onSetSuggested(section.parent_id, child.room_id, !entry.suggested);
                      }}
                    >
                      <StarFourIcon size={16} />{i18n.t(
                        entry.suggested ? 'room.lobbyUnmarkSuggested' : 'room.lobbyMarkSuggested'
                      )}
                    </ActionMenuItem>
                    <ActionMenuItem
                      onSelect={() => {
                        onMove(section, child.room_id, -1);
                      }}
                    >
                      <ArrowUpIcon size={16} />{i18n.t('room.menuMoveUp')}
                    </ActionMenuItem>
                    <ActionMenuItem
                      onSelect={() => {
                        onMove(section, child.room_id, 1);
                      }}
                    >
                      <ArrowDownIcon size={16} />{i18n.t('room.menuMoveDown')}
                    </ActionMenuItem>
                    {#if otherTargets.length > 0 && canLeaveParent(child.room_id)}
                      <ActionMenuSub label={i18n.t('room.lobbyMoveTo')}>
                        {#snippet trigger()}
                          <ArrowsLeftRightIcon size={16} />{i18n.t('room.lobbyMoveTo')}
                        {/snippet}
                        {#each otherTargets as target (target.id)}
                          <ActionMenuItem
                            onSelect={() => {
                              onMoveTo(section, entry, target.id);
                            }}
                          >
                            {target.name}
                          </ActionMenuItem>
                        {/each}
                      </ActionMenuSub>
                    {/if}
                    <ActionMenuItem
                      destructive
                      onSelect={() => {
                        removeEntry(entry);
                      }}
                    >
                      <TrashIcon size={16} />{i18n.t('common.remove')}
                    </ActionMenuItem>
                  {/if}
                </IconContext>
              </ActionMenu>
            </div>
          </li>
        {/each}
      </ul>
      {#if placeholderRows(section) > 0}
        <LobbyRoomPlaceholder rows={placeholderRows(section)} divided={section.rooms.length > 0} />
      {/if}
      {#if section.failed}
        <p class="section-failed">
          <span>{i18n.t('room.lobbyFailed')}</span>
          <Button
            variant="ghost"
            size="small"
            onclick={() => {
              onRetry(section.parent_id);
            }}
          >
            {i18n.t('common.retry')}
          </Button>
        </p>
      {/if}
    </div>
  {/if}
</div>

<ConfirmDialog
  open={pendingSubspaceRemoval}
  onOpenChange={(next: boolean) => {
    pendingSubspaceRemoval = next;
  }}
  title={i18n.t('room.lobbyRemoveConfirm', {
    room: section.space ? label(section.space) : '',
  })}
  confirmLabel={i18n.t('common.remove')}
  onConfirm={() => {
    pendingSubspaceRemoval = false;
    onRemoveSubspace(section);
  }}
/>

<ConfirmDialog
  open={pendingRemoval !== null}
  onOpenChange={(next: boolean) => {
    if (!next) pendingRemoval = null;
  }}
  title={i18n.t('room.lobbyRemoveConfirm', { room: pendingRemoval?.label ?? '' })}
  confirmLabel={i18n.t('common.remove')}
  onConfirm={confirmRemoval}
/>

<style>
  .section {
    display: grid;
    gap: var(--space-200);
    grid-template-columns: minmax(0, 1fr);
  }

  .section-header {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-200);
    padding: 0 var(--space-200);
  }

  :global(.section-toggle) {
    align-items: center;
    background: none;
    border: 0;
    border-radius: var(--radius);
    color: inherit;
    cursor: pointer;
    display: flex;
    flex: 1 1 10rem;
    font: inherit;
    gap: var(--space-300);
    min-width: 0;
    padding: var(--space-200);
    text-align: start;
  }

  :global(.section-toggle:hover) {
    background: var(--bg-container-hover);
  }

  :global(.section-toggle:focus-visible) {
    outline: var(--focus-ring-width) solid var(--focus-ring);
    outline-offset: var(--focus-ring-offset);
  }

  .section-name {
    font-size: var(--font-size-heading);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .caret {
    align-items: center;
    color: var(--surface-var-on-container);
    display: inline-flex;
  }

  @media (prefers-reduced-motion: no-preference) {
    .caret {
      transition: transform var(--duration-fast) var(--ease-smooth-out);
    }
  }

  .caret.closed {
    transform: rotate(-90deg);
  }

  .category {
    background: var(--bg-container);
    border: var(--border-width) solid var(--bg-container-line);
    border-radius: var(--radius);
    color: var(--bg-on-container);
    overflow: hidden;
  }

  .rooms {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    list-style: none;
    margin: 0;
    padding: 0;
  }

  .room {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-400);
    padding: var(--space-300) var(--space-400);
  }

  .room + .room {
    border-top: var(--border-width) solid var(--bg-container-line);
  }

  .section-header.drop-into {
    border-radius: var(--radius);
    box-shadow: inset 0 0 0 2px var(--primary-main);
  }

  .room.dragging {
    opacity: 0.4;
  }

  .room.drop-above {
    box-shadow: inset 0 2px 0 0 var(--primary-main);
  }

  .room.drop-below {
    box-shadow: inset 0 -2px 0 0 var(--primary-main);
  }

  .drag-handle {
    align-items: center;
    color: var(--surface-var-on-container);
    cursor: grab;
    display: inline-flex;
    flex: none;
    margin-inline-start: calc(-1 * var(--space-300));
  }

  .room:hover {
    background: var(--bg-container-hover);
  }

  .room-text {
    display: grid;
    flex: 1 1 7rem;
    gap: var(--space-050);
    grid-template-columns: minmax(0, 1fr);
    min-width: 0;
  }

  .room-name {
    align-items: center;
    display: flex;
    font-weight: var(--font-weight-medium);
    min-width: 0;
  }

  .room-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .room-meta {
    align-items: center;
    color: var(--surface-var-on-container);
    display: flex;
    font-size: var(--font-size-small);
    gap: var(--space-200);
    min-width: 0;
  }

  .members,
  .divider,
  .badge {
    flex: none;
    white-space: nowrap;
  }

  .divider {
    color: var(--surface-var-container-line);
  }

  .room-topic {
    background: transparent;
    border: 0;
    color: inherit;
    cursor: pointer;
    font: inherit;
    min-width: 0;
    overflow: hidden;
    padding: 0;
    text-align: start;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .room-topic:hover {
    color: var(--surface-on-container);
    text-decoration: underline;
  }

  .room-topic:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring);
    outline-offset: var(--focus-ring-offset);
  }

  .room-error {
    color: var(--crit-main);
    font-size: var(--font-size-small);
  }

  .badge {
    background: var(--surface-var-container);
    border-radius: var(--radius-pill);
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
    font-weight: var(--font-weight-medium);
    padding: 0 var(--space-150);
  }

  .room-actions {
    align-items: center;
    display: flex;
    flex: none;
    gap: var(--space-200);
    margin-inline-start: auto;
  }

  .room-avatar {
    display: inline-flex;
  }

  .section-failed {
    align-items: center;
    color: var(--surface-var-on-container);
    display: flex;
    flex-wrap: wrap;
    font-size: var(--font-size-small);
    gap: var(--space-200);
    margin: 0;
    padding: var(--space-300) var(--space-400);
  }

  @media (width >= 42rem) {
    .room-actions {
      margin-inline-start: 0;
    }
  }
</style>
