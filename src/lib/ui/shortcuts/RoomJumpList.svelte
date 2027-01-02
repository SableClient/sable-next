<script lang="ts">
  import EmptyState from '#lib/ui/primitives/EmptyState.svelte';
  import MagnifyingGlassIcon from 'phosphor-svelte/lib/MagnifyingGlassIcon';
  import type { RoomListItemView } from '#src/generated/protocol';
  import LinkIcon from 'phosphor-svelte/lib/LinkIcon';
  import { i18n } from '#lib/i18n.js';
  import { useRoomList } from '#lib/rooms/room-list.svelte.js';
  import Avatar from '#lib/ui/primitives/Avatar.svelte';
  import RoomIcon from '#lib/ui/primitives/RoomIcon.svelte';
  import TextInput from '#lib/ui/primitives/TextInput.svelte';
  import UnreadBadge from '#lib/ui/primitives/UnreadBadge.svelte';
  import { isComposingKey } from '#lib/ui/shortcuts/binding.js';
  import '#lib/ui/primitives/menu.css';

  import { fuzzyMatchParts } from './fuzzy.js';
  import { jumpSections, parentSpaceNames, parseJumpQuery } from './room-jump.js';
  import { scrollHint } from '#lib/ui/scroll-hint.js';
  import { keepInView } from '#lib/ui/keep-in-view.js';
  import '#lib/ui/primitives/dialog-body.css';

  interface Props {
    onSelect: (room: RoomListItemView) => void;
    onClose?: () => void;
    onFindOrJoin?: (query: string) => void;
  }

  let { onSelect, onClose, onFindOrJoin }: Props = $props();

  const roomList = useRoomList();
  const uid = $props.id();
  const inputId = `${uid}-input`;
  const listboxId = `${uid}-listbox`;

  let query = $state('');
  let activeIndex = $state(0);
  let parsed = $derived(parseJumpQuery(query));
  let entries = $derived(
    jumpSections(roomList.rooms, query, (room) => roomList.badgeUnreadFor(room)).flatMap(
      ({ heading, rooms }) =>
        rooms.map((room, index) => ({ room, heading: index === 0 ? heading : null }))
    )
  );
  let parents = $derived(parentSpaceNames(roomList.rooms));
  let results = $derived(entries.map(({ room }) => room));
  let active = $derived(Math.min(activeIndex, Math.max(0, results.length - 1)));

  function headingLabel(heading: 'unread' | 'recent' | 'matches'): string | null {
    if (heading === 'unread') return i18n.t('shortcuts.paletteUnread');
    if (heading === 'recent') return i18n.t('shortcuts.paletteRecents');
    if (parsed.kind === 'space') return i18n.t('shortcuts.paletteScopeSpaces');
    if (parsed.kind === 'direct') return i18n.t('shortcuts.paletteScopeDirect');
    if (parsed.kind === 'room') return i18n.t('shortcuts.paletteScopeRooms');
    return null;
  }
  let fallback = $derived(
    onFindOrJoin !== undefined && results.length === 0 && query.trim() !== ''
  );

  function optionId(index: number): string {
    return `${uid}-option-${index}`;
  }

  function onKeydown(event: KeyboardEvent): void {
    if (isComposingKey(event)) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (results.length > 0) activeIndex = (active + 1) % results.length;
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (results.length > 0) activeIndex = (active - 1 + results.length) % results.length;
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const room = results[active];
      if (room) onSelect(room);
      else if (fallback) onFindOrJoin?.(query.trim());
    } else if (event.key === 'Escape') {
      onClose?.();
    }
  }
</script>

<div class="dialog-body jump-list">
  <TextInput
    id={inputId}
    bind:value={query}
    onkeydown={onKeydown}
    role="combobox"
    aria-expanded="true"
    aria-controls={listboxId}
    aria-activedescendant={results.length > 0 ? optionId(active) : undefined}
    aria-autocomplete="list"
    aria-label={i18n.t('shortcuts.paletteTitle')}
    placeholder={i18n.t('common.searchRooms')}
    autocomplete="off"
  />
  <p class="hint">{i18n.t('shortcuts.paletteHint')}</p>
  {#if fallback}
    <button
      type="button"
      class="menu-item option selection-highlight"
      onclick={() => onFindOrJoin?.(query.trim())}
    >
      <LinkIcon aria-hidden="true" />
      <span class="text">
        <span class="name">{i18n.t('shortcuts.paletteFindOrJoin', { query: query.trim() })}</span>
      </span>
    </button>
  {:else if results.length === 0}
    <EmptyState icon={MagnifyingGlassIcon} title={i18n.t('shortcuts.paletteEmpty')} compact />
  {:else}
    <ul
      id={listboxId}
      role="listbox"
      aria-label={i18n.t('shortcuts.paletteTitle')}
      {@attach keepInView(() => active)}
      {@attach scrollHint}
    >
      {#each entries as { room, heading }, index (room.room_id)}
        {const name = $derived(room.display_name)}
        {const avatar = $derived(room.display_avatar_url)}
        {const parent = $derived(parents.get(room.room_id))}
        {const label = $derived(heading && headingLabel(heading))}
        {#if label}<li role="presentation" class="heading">{label}</li>{/if}
        <li role="presentation">
          <button
            type="button"
            class="menu-item option selection-highlight"
            id={optionId(index)}
            role="option"
            tabindex="-1"
            data-index={index}
            aria-selected={index === active}
            onclick={() => onSelect(room)}
          >
            <Avatar
              class={['jump-avatar', { glyph: !avatar }]}
              size="small"
              id={avatar ? room.room_id : null}
              src={avatar}
              {name}
              uniform
            >
              <RoomIcon
                roomKind={room.room_kind}
                hasParent={parents.has(room.room_id)}
                joinRule={room.join_rule}
              />
            </Avatar>
            <span class="text">
              <span class="name">
                {#each fuzzyMatchParts(name, parsed.text) as part, partIndex (partIndex)}
                  {#if part.match}
                    <mark>
                      {part.text}
                    </mark>
                  {:else}
                    {part.text}
                  {/if}
                {/each}
              </span>
              {#if parent}<span class="parent">{parent}</span>{/if}
            </span>
            <UnreadBadge
              counts={roomList.badgeUnreadFor(room)}
              dm={room.is_direct}
              aria-hidden="true"
            />
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .jump-list {
    gap: var(--space-200);
  }

  ul {
    display: grid;
    gap: var(--space-100);
    list-style: none;
    margin: 0;
    max-height: 24rem;
    overflow-y: auto;
    padding: 0;
  }

  .option {
    --menu-item-height: var(--control-height-500);
    --menu-item-gap: var(--space-300);
  }

  .option[aria-selected='true'] {
    background: var(--surface-container-active);
  }

  .jump-list :global(.jump-avatar.glyph) {
    opacity: var(--opacity-p500);
  }

  .jump-list :global(.jump-avatar.glyph .avatar-fallback) {
    background: none;
  }

  .text {
    display: grid;
    flex: 1;
    min-width: 0;
    text-align: start;
  }

  .name,
  .parent {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .parent {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
  }

  mark {
    background: none;
    color: var(--primary-main);
    font-weight: var(--font-weight-bold);
  }

  .heading {
    padding-block-start: var(--space-100);
  }

  .heading,
  .hint {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
    margin: 0;
  }
</style>
