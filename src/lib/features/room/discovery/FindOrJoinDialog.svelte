<script lang="ts">
  import { goto } from '$app/navigation';
  import { onDestroy, untrack } from 'svelte';
  import CaretDownIcon from 'phosphor-svelte/lib/CaretDownIcon';

  import type { RoomPreviewView, UserDirectoryEntryView } from '#src/generated/protocol';

  import { useCoreClient } from '#lib/core/context.js';
  import { isUserId } from '#lib/guards.js';
  import { i18n } from '#lib/i18n.js';
  import { findOrJoinState } from '#lib/ui/find-or-join-state.svelte.js';
  import { afterOverlayPops } from '#lib/platform/overlay-back.svelte.js';
  import { redact } from '#lib/privacy/redact.js';
  import { parseJoinAddress } from '#lib/rooms/join-address.js';
  import { joinErrorMessage } from '#lib/rooms/join-errors.js';
  import { joinOrKnockPath, joinOrOfferKnock, knockPagePath } from '#lib/rooms/join-or-knock.js';
  import { existingChatPath, roomSectionPath } from '#lib/rooms/permalink.js';
  import { useRoomList } from '#lib/rooms/room-list.svelte.js';
  import Alert from '#lib/ui/primitives/Alert.svelte';
  import Avatar from '#lib/ui/primitives/Avatar.svelte';
  import Button from '#lib/ui/primitives/Button.svelte';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';
  import ResponsiveDialog from '#lib/ui/primitives/ResponsiveDialog.svelte';
  import Spinner from '#lib/ui/primitives/Spinner.svelte';
  import TextInput from '#lib/ui/primitives/TextInput.svelte';
  import { isComposingKey } from '#lib/ui/shortcuts/binding.js';

  import DirectoryProfile from '../members/DirectoryProfile.svelte';
  import { UserDirectoryLookup } from '../members/user-directory-lookup.svelte.js';
  import UserSuggestionList from '../members/UserSuggestionList.svelte';
  import '#lib/ui/primitives/dialog-body.css';

  const core = useCoreClient();
  const roomList = useRoomList();
  const directory = new UserDirectoryLookup(core);
  const inputId = $props.id();
  const hintId = `${inputId}-hint`;
  const listId = `${inputId}-people`;

  let value = $state('');
  let preview = $state<RoomPreviewView | null>(null);
  let previewing = $state(false);
  let busy = $state(false);
  let failed = $state<string | null>(null);
  let topicClipped = $state(false);
  let topicOpen = $state(false);
  let suggestionList = $state<UserSuggestionList>();
  let personProfile = $state<DirectoryProfile>();

  let room = $derived(parseJoinAddress(value) ?? null);
  let roomKey = $derived(room ? JSON.stringify([room.address, room.via]) : null);
  let term = $derived(room ? '' : value.trim());
  let people = $derived.by<UserDirectoryEntryView[]>(() => {
    const self = core.session?.user_id;
    const found = directory.results.filter((entry) => entry.user_id !== self);
    if (!isUserId(term) || term === self || found.some((entry) => entry.user_id === term)) {
      return found;
    }
    const typed = {
      user_id: term,
      display_name: null,
      avatar_url: null,
      real_name: null,
      real_avatar_url: null,
    };
    return [typed, ...found];
  });
  let listed = $derived(!room && people.length > 0);
  let knock = $derived(preview?.join_rule === 'knock' || preview?.join_rule === 'knock_restricted');
  let joined = $derived(preview?.state === 'joined');
  let actionLabel = $derived(
    joined ? i18n.t('findOrJoin.open') : knock ? i18n.t('common.askToJoin') : i18n.t('common.join')
  );

  $effect(() => {
    if (!findOrJoinState.open) return;
    untrack(() => {
      value = findOrJoinState.initial;
      failed = null;
    });
  });

  $effect(() => {
    directory.search(term);
  });

  $effect(() => {
    const key = roomKey;
    preview = null;
    failed = null;
    topicClipped = false;
    topicOpen = false;
    previewing = key !== null;
    if (key === null) return;

    const [address, via] = JSON.parse(key) as [string, string[]];
    let current = true;
    const timer = setTimeout(() => {
      core.rpc.rooms
        .preview({ address, via })
        .then((next) => {
          if (current) preview = next;
        })
        .catch((error: unknown) => {
          console.debug('[sable room] preview unavailable', error);
        })
        .finally(() => {
          if (current) previewing = false;
        });
    }, 300);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  });

  onDestroy(() => {
    directory.cancel();
  });

  function close(): void {
    findOrJoinState.open = false;
  }

  async function leaveTo(target: string): Promise<void> {
    close();
    await afterOverlayPops();
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- every caller passes a resolved path
    await goto(target);
  }

  async function enterRoom(): Promise<void> {
    if (!room || busy || previewing) return;
    if (joined && preview) {
      await leaveTo(roomSectionPath(roomList.rooms, preview.room_id));
      return;
    }
    if (knock) {
      await leaveTo(knockPagePath(room.address, room.via));
      return;
    }

    busy = true;
    failed = null;
    try {
      await leaveTo(joinOrKnockPath(await joinOrOfferKnock(core.rpc, room.address, room.via)));
    } catch (error) {
      console.warn('[sable room] join failed', error);
      failed = joinErrorMessage(error);
    } finally {
      busy = false;
    }
  }

  async function viewDetails(): Promise<void> {
    if (room) await leaveTo(knockPagePath(room.address, room.via));
  }

  function measureTopic(node: HTMLElement): void {
    topicClipped = node.scrollWidth > node.clientWidth;
  }

  function showPerson(userId: string): void {
    const chat = existingChatPath(roomList.rooms, userId);
    if (chat !== null) {
      void leaveTo(chat);
      return;
    }
    const index = people.findIndex((entry) => entry.user_id === userId);
    const option = document.getElementById(`${listId}-${String(index)}`);
    if (option) personProfile?.show(userId, option);
  }

  function onKeydown(event: KeyboardEvent): void {
    if (isComposingKey(event) || suggestionList?.handleKey(event)) return;
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (room) void enterRoom();
    else if (people[0] && (!directory.searching || people[0].user_id === term)) {
      showPerson(people[0].user_id);
    }
  }
</script>

<ResponsiveDialog
  bind:open={findOrJoinState.open}
  label={i18n.t('nav.findOrJoin')}
  closeLabel={i18n.t('common.close')}
>
  {#snippet children(desktop)}
    <div class={['dialog-body', 'find-or-join', { sheet: !desktop }]}>
      <header>
        <h2>{i18n.t('nav.findOrJoin')}</h2>
        {#if directory.searching}<Spinner small label={i18n.t('findOrJoin.searching')} />{/if}
      </header>

      <TextInput
        id={inputId}
        bind:value
        onkeydown={onKeydown}
        role="combobox"
        aria-expanded={listed}
        aria-controls={listed ? listId : undefined}
        aria-activedescendant={suggestionList?.activeOptionId()}
        aria-autocomplete="list"
        aria-label={i18n.t('nav.findOrJoin')}
        aria-describedby={term === '' && !room ? hintId : undefined}
        placeholder={i18n.t('findOrJoin.placeholder')}
        autocomplete="off"
        autocapitalize="none"
        spellcheck={false}
      />

      {#if room}
        <div class="room">
          {#if previewing}
            <div class="pending" role="status"><Spinner /></div>
          {:else if preview}
            {const name = $derived(preview.name ?? preview.canonical_alias ?? room.address)}
            <span class="room-avatar">
              <Avatar id={preview.room_id} src={preview.avatar_url} openable={true} {name} />
            </span>
            <div class="identity">
              <span class={['room-name', { forum: preview.room_kind === 'forum' }]}>
                <span class="room-label">{name}</span>
                {#if preview.room_kind === 'forum'}<span class="badge">
                    {i18n.t('forum.experimentalLabel')}
                  </span>{/if}
                {#if preview.room_kind === 'calendar'}<span class="badge">
                    {i18n.t('calendar.label')}
                  </span>{/if}
                {#if preview.room_kind === 'space'}<span class="badge">
                    {i18n.t('nav.space')}
                  </span>{/if}
                {#if preview.room_kind === 'voice'}<span class="badge">
                    {i18n.t('common.voiceRoom')}
                  </span>{/if}
              </span>
              {#if preview.canonical_alias}<span class="detail">
                  {redact(preview.canonical_alias)}
                </span>{/if}
              {#if preview.num_joined_members != null}
                <span class="detail">
                  {i18n.t('join.members', { count: preview.num_joined_members })}
                </span>
              {/if}
              {#if preview.topic_preview}
                <span class={['topic', { open: topicOpen }]} {@attach measureTopic}>
                  {preview.topic_preview}
                </span>
                {#if topicClipped || topicOpen}
                  <IconButton
                    class={['topic-toggle', { open: topicOpen }]}
                    size="small"
                    variant="ghost"
                    label={i18n.t(topicOpen ? 'findOrJoin.hideTopic' : 'findOrJoin.showTopic')}
                    aria-expanded={topicOpen}
                    onclick={() => {
                      topicOpen = !topicOpen;
                    }}
                  >
                    <CaretDownIcon />
                  </IconButton>
                {/if}
              {/if}
            </div>
          {:else}
            <p class="note">{i18n.t('findOrJoin.previewUnavailable', { address: room.address })}</p>
          {/if}
        </div>
      {:else if people.length > 0}
        <UserSuggestionList
          bind:this={suggestionList}
          id={listId}
          entries={people}
          action={(userId) =>
            i18n.t(
              existingChatPath(roomList.rooms, userId) === null
                ? 'timeline.userProfile'
                : 'timeline.profileOpenDirect'
            )}
          onSelect={showPerson}
        />
      {:else if term !== '' && !directory.searching}
        <p class="note" role="status">
          {i18n.t(directory.failed ? 'findOrJoin.searchFailed' : 'findOrJoin.noPeople')}
        </p>
      {:else if term === ''}
        <div class="note" id={hintId}>
          <p>{i18n.t('findOrJoin.roomHint')}</p>
          <p>{i18n.t('findOrJoin.personHint')}</p>
        </div>
      {/if}

      {#if failed}
        <Alert variant="critical" role="alert">{failed}</Alert>
      {/if}

      {#if room}
        <footer>
          {#if preview && !joined}
            <Button
              variant="ghost"
              disabled={busy}
              onclick={() => {
                void viewDetails();
              }}
            >
              {i18n.t('findOrJoin.viewDetails')}
            </Button>
          {/if}
          <Button
            variant="primary"
            loading={busy}
            disabled={previewing}
            onclick={() => {
              void enterRoom();
            }}
          >
            {actionLabel}
          </Button>
        </footer>
      {/if}
    </div>
  {/snippet}
</ResponsiveDialog>

<DirectoryProfile bind:this={personProfile} entries={people} {inputId} onLeave={close} />

<style>
  .find-or-join {
    gap: var(--space-400);
    width: min(26rem, calc(100vw - 2rem));
  }

  .find-or-join.sheet {
    padding: 0 var(--space-400);
    width: auto;
  }

  header {
    align-items: center;
    display: flex;
    justify-content: space-between;
  }

  h2 {
    font-size: var(--font-size-heading);
    line-height: var(--line-height-heading);
    margin: 0;
  }

  .room {
    align-items: center;
    display: flex;
    gap: var(--space-300);
    min-height: var(--control-height-500);
  }

  .pending {
    display: flex;
    flex: 1;
    justify-content: center;
  }

  .identity {
    display: grid;
    min-width: 0;
  }

  .detail,
  .topic {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .topic.open {
    max-height: 30dvh;
    overflow-wrap: anywhere;
    overflow-y: auto;
    white-space: pre-line;
  }

  .identity :global(.topic-toggle) {
    justify-self: center;
  }

  .identity :global(.topic-toggle.open svg) {
    transform: rotate(180deg);
  }

  .detail,
  .topic,
  .note {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
  }

  .note,
  .note p {
    margin: 0;
  }

  footer {
    align-self: flex-end;
    display: flex;
    gap: var(--space-200);
  }

  .room-avatar {
    display: inline-flex;
  }

  .room-name {
    align-items: center;
    display: flex;
    gap: var(--space-200);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .room-name.forum {
    flex-wrap: wrap;
    row-gap: var(--space-050);
  }

  .room-label {
    font-weight: var(--font-weight-500);
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .badge {
    background: var(--surface-var-container);
    border-radius: var(--radius-pill);
    color: var(--surface-var-on-container);
    flex: none;
    font-size: var(--font-size-small);
    font-weight: var(--font-weight-medium);
    padding: 0 var(--space-150);
  }
</style>
