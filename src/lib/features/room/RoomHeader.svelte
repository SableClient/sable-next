<script lang="ts">
  import type { Snippet } from 'svelte';
  import { i18n } from '#lib/i18n.js';
  import BugIcon from 'phosphor-svelte/lib/BugIcon';
  import MagnifyingGlassIcon from 'phosphor-svelte/lib/MagnifyingGlassIcon';
  import ChatCircleIcon from 'phosphor-svelte/lib/ChatCircleIcon';
  import LockSimpleIcon from 'phosphor-svelte/lib/LockSimpleIcon';
  import LockSimpleOpenIcon from 'phosphor-svelte/lib/LockSimpleOpenIcon';
  import PhoneIcon from 'phosphor-svelte/lib/PhoneIcon';
  import VideoCameraIcon from 'phosphor-svelte/lib/VideoCameraIcon';
  import SpeakerHighIcon from 'phosphor-svelte/lib/SpeakerHighIcon';
  import UserCircleIcon from 'phosphor-svelte/lib/UserCircleIcon';
  import type { MemberView, PresenceView } from '#src/generated/protocol';

  import Avatar from '#lib/ui/primitives/Avatar.svelte';
  import PanelHeader from '#lib/ui/primitives/PanelHeader.svelte';
  import ActionMenu from '#lib/ui/primitives/ActionMenu.svelte';
  import ActionMenuItem from '#lib/ui/primitives/ActionMenuItem.svelte';
  import PanelHeaderButton from '#lib/ui/primitives/PanelHeaderButton.svelte';
  import PresenceDot from '#lib/ui/primitives/PresenceDot.svelte';
  import Tooltip from '#lib/ui/primitives/Tooltip.svelte';

  import { participantKeys } from '#lib/features/call/participant-keys.js';
  import { preferences, setPreference } from '#lib/settings/preferences.svelte.js';

  import { memberIdentity } from '#lib/rooms/member-identity.js';
  import RoomBackButton from './RoomBackButton.svelte';

  const MAX_FACES = 3;

  interface Props {
    roomId: string;
    roomName: string;
    roomAvatar: string | null;
    topic?: string | null;
    encrypted?: boolean | null;
    publicRoom?: boolean;
    presence?: PresenceView | null;
    isVoice: boolean;
    callParticipants: readonly string[];
    members: readonly MemberView[];
    membersOpen?: boolean;
    joinRequests?: boolean;
    searchOpen?: boolean;
    onCall?: ((camera: boolean) => void) | null;
    onToggleChat?: (() => void) | null;
    chatOpen?: boolean;
    chatBeside?: boolean;
    onBack: () => void;
    backUnread?: number;
    onMembers: () => void;
    onSearch: () => void;
    onTopic?: (() => void) | null;
    onHeaderClick?: () => void;
    phone?: boolean;
    showMobileActions?: boolean;
    pins?: Snippet;
    actions?: Snippet;
    menu?: Snippet;
  }

  let {
    roomId,
    roomName,
    roomAvatar,
    topic = null,
    encrypted = null,
    publicRoom = false,
    presence = null,
    isVoice,
    callParticipants,
    members,
    membersOpen = false,
    joinRequests = false,
    searchOpen = false,
    onCall = null,
    onToggleChat = null,
    chatOpen = false,
    chatBeside = false,
    onBack,
    backUnread = 0,
    onMembers,
    onSearch,
    onTopic = null,
    onHeaderClick,
    phone = false,
    showMobileActions = false,
    pins,
    actions,
    menu,
  }: Props = $props();

  let inVoice = $derived(callParticipants.map((userId) => memberIdentity(members, userId)));
  let inVoiceKeys = $derived(participantKeys(inVoice.map((entry) => entry.userId)));
  let voiceLabel = $derived(
    inVoice.length > 0
      ? i18n.t('timeline.inVoiceNames', {
          names: [...new Set(inVoice.map((entry) => entry.name))].join(', '),
        })
      : i18n.t('common.voiceRoom')
  );
  let encryptionLabel = $derived(
    encrypted === null || (!encrypted && publicRoom)
      ? null
      : encrypted
        ? i18n.t('room.encryptionOn')
        : i18n.t('room.encryptionNotOn')
  );

  let topicShown = $derived(topic !== null && topic.trim() !== '' && onTopic !== null);
</script>

<PanelHeader
  class="room-header"
  data-sable="room-header"
  suffixToolbarLabel={i18n.t('room.actionsLabel')}
  onMainClick={phone ? onHeaderClick : undefined}
>
  {#snippet prefix()}
    <RoomBackButton {onBack} unread={backUnread} />

    <span class="room-avatar">
      <Avatar id={roomId} src={roomAvatar} openable={true} name={roomName} size="small" />
    </span>
  {/snippet}

  {#snippet main({ caret })}
    <div class={['room-identity', { 'with-topic': topicShown }]}>
      <div class="room-title">
        <h1 tabindex="-1" data-room-heading><bdi>{roomName}</bdi></h1>
        {#if preferences.showEncryptionStatusIcon && encryptionLabel !== null}
          <Tooltip label={encryptionLabel}>
            {#snippet trigger({ props })}
              <span {...props} class="encryption-state" role="img" aria-label={encryptionLabel}>
                {#if encrypted}
                  <LockSimpleIcon class="encrypted" />
                {:else}
                  <LockSimpleOpenIcon />
                {/if}
              </span>
            {/snippet}
          </Tooltip>
        {/if}
        {#if presence && presence !== 'offline'}
          <PresenceDot {presence} label={i18n.t(`presence.${presence}`)} size="medium" />
        {/if}
        {#if caret}
          {@render caret()}
        {/if}
      </div>
      {#if topicShown}
        {#if phone}
          <div class="room-topic">{topic}</div>
        {:else}
          <button class="room-topic" type="button" onclick={onTopic}><bdi>{topic}</bdi></button>
        {/if}
      {/if}
    </div>
    {#if isVoice || inVoice.length > 0}
      <Tooltip label={voiceLabel}>
        {#snippet trigger({ props })}
          <span
            {...props}
            class={['voice-chip', { live: inVoice.length > 0 }]}
            role="img"
            aria-label={voiceLabel}
          >
            <SpeakerHighIcon />
            {#if inVoice.length > 0}
              <span class="voice-faces">
                {#each inVoice.slice(0, MAX_FACES) as participant, index (inVoiceKeys[index])}
                  <Avatar
                    class="voice-face"
                    src={participant.avatar}
                    name={participant.name}
                    id={participant.userId}
                  />
                {/each}
              </span>
              <span class="voice-count">{inVoice.length}</span>
            {/if}
          </span>
        {/snippet}
      </Tooltip>
    {/if}
  {/snippet}

  {#snippet suffix()}
    {#if onToggleChat}
      <PanelHeaderButton
        class="chat-toggle"
        label={
          chatBeside
            ? chatOpen
              ? i18n.t('call.hideChat')
              : i18n.t('call.showChat')
            : chatOpen
              ? i18n.t('call.showCall')
              : i18n.t('call.showChat')
        }
        aria-pressed={chatOpen}
        onclick={onToggleChat}
      >
        {#if chatOpen && !chatBeside}
          <PhoneIcon />
        {:else}
          <ChatCircleIcon weight={chatOpen ? 'fill' : 'regular'} />
        {/if}
      </PanelHeaderButton>
    {/if}
    {#if onCall}
      {#if inVoice.length > 0}
        <PanelHeaderButton
          class="call-button"
          label={i18n.t('call.join')}
          onclick={() => onCall(false)}
        >
          <PhoneIcon />
        </PanelHeaderButton>
      {:else}
        <ActionMenu label={i18n.t('call.start')}>
          {#snippet trigger({ props })}
            <PanelHeaderButton
              {...props}
              class="call-button selection-open"
              label={i18n.t('call.start')}
            >
              <PhoneIcon />
            </PanelHeaderButton>
          {/snippet}
          <ActionMenuItem onSelect={() => onCall(false)}>
            <PhoneIcon aria-hidden="true" />
            {i18n.t('call.voice')}
          </ActionMenuItem>
          <ActionMenuItem onSelect={() => onCall(true)}>
            <VideoCameraIcon aria-hidden="true" />
            {i18n.t('call.video')}
          </ActionMenuItem>
        </ActionMenu>
      {/if}
    {/if}
    {#if preferences.developerTools && preferences.hiddenEventsHeaderToggle}
      <PanelHeaderButton
        class="hidden-events-toggle"
        label={i18n.t('settings.showHiddenEvents')}
        aria-pressed={preferences.showHiddenEvents}
        onclick={() => setPreference('showHiddenEvents', !preferences.showHiddenEvents)}
      >
        <BugIcon weight={preferences.showHiddenEvents ? 'fill' : 'regular'} />
      </PanelHeaderButton>
    {/if}
    <PanelHeaderButton
      class="search-button"
      label={i18n.t('common.searchMessages')}
      aria-pressed={searchOpen}
      onclick={onSearch}
    >
      <MagnifyingGlassIcon weight={searchOpen ? 'fill' : 'regular'} />
    </PanelHeaderButton>
    {#if !phone && !showMobileActions}
      {@render pins?.()}
      {@render actions?.()}
      <PanelHeaderButton
        class="members-button"
        label={joinRequests ? i18n.t('room.membersWithRequests') : i18n.t('timeline.members')}
        aria-pressed={membersOpen}
        onclick={onMembers}
      >
        <UserCircleIcon weight={membersOpen ? 'fill' : 'regular'} />
        {#if joinRequests}<span class="request-dot"></span>{/if}
      </PanelHeaderButton>
      {@render menu?.()}
    {:else if showMobileActions}
      {@render actions?.()}
    {/if}
  {/snippet}
</PanelHeader>

<style>
  :global(.panel-header.room-header) {
    flex-wrap: wrap;
    row-gap: 0;
  }

  :global(.room-header > .main) {
    flex-basis: 5rem;
    min-height: calc(var(--header-height) - var(--border-width));
    min-width: 0;
  }

  :global(.room-header > .suffix) {
    margin-inline-start: auto;
  }

  .room-identity {
    display: grid;
    flex: 1;
    min-width: 0;
  }

  .room-title {
    align-items: center;
    display: flex;
    gap: var(--space-150);
    min-width: 0;
  }

  .room-title > :global(svg),
  .encryption-state :global(svg) {
    height: var(--size-x50);
    width: var(--size-x50);
  }

  h1 {
    font-size: var(--font-size-heading);
    line-height: var(--line-height-heading);
    margin: 0;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  h1:focus {
    outline: none;
  }

  .room-identity.with-topic h1 {
    font-size: var(--font-size-body);
  }

  .room-topic {
    background: transparent;
    border: 0;
    color: var(--surface-var-on-container);
    cursor: pointer;
    font: inherit;
    font-size: var(--font-size-small);
    line-height: var(--line-height-small);
    margin: 0;
    overflow: hidden;
    padding: 0;
    text-align: start;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  button.room-topic:hover {
    color: var(--surface-on-container);
    text-decoration: underline;
  }

  button.room-topic:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring);
    outline-offset: var(--focus-ring-offset);
  }

  .room-avatar {
    display: none;
  }

  .voice-chip {
    align-items: center;
    background: var(--surface-var-container);
    border-radius: var(--radius-pill);
    color: var(--surface-var-on-container);
    display: flex;
    flex: 0 0 auto;
    gap: var(--space-100);
    padding: var(--space-050) var(--space-200);
  }

  .voice-chip.live {
    background: var(--primary-container);
    color: var(--primary-on-container);
  }

  .voice-chip :global(svg) {
    height: var(--icon-size-small);
    width: var(--icon-size-small);
  }

  .voice-faces {
    display: flex;
  }

  .encryption-state {
    color: var(--primary-main);
    display: flex;

    :global(.encrypted) {
      color: var(--success-main);
    }
  }

  .voice-faces :global(.avatar-root.voice-face) {
    --avatar-size: 1.25rem;

    border: var(--border-width) solid var(--surface-container);
  }

  .voice-faces :global(.avatar-root.voice-face:not(:first-child)) {
    margin-inline-start: calc(-1 * var(--space-150));
  }

  .voice-count {
    font-size: var(--font-size-small);
    font-weight: var(--font-weight-bold);
  }

  :global(.back-button) {
    display: inline-flex;
  }

  .request-dot {
    background: var(--success-main);
    border: var(--border-width) solid var(--bg-container);
    border-radius: var(--radii-pill);
    height: 0.5rem;
    inset-block-start: var(--space-100);
    inset-inline-end: var(--space-100);
    position: absolute;
    width: 0.5rem;
  }

  :global(.back-button svg),
  :global(.members-button svg),
  :global(.room-menu-button svg) {
    height: var(--icon-size-medium);
    width: var(--icon-size-medium);
  }

  @media (--app-layout) {
    :global(.back-button) {
      display: none;
    }

    .room-avatar {
      display: inline-flex;
    }
  }
</style>
