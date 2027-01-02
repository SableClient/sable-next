<script lang="ts">
  import ChatsIcon from 'phosphor-svelte/lib/ChatsIcon';
  import CalendarDotsIcon from 'phosphor-svelte/lib/CalendarDotsIcon';
  import ChatsTeardropIcon from 'phosphor-svelte/lib/ChatsTeardropIcon';
  import GlobeIcon from 'phosphor-svelte/lib/GlobeIcon';
  import LockIcon from 'phosphor-svelte/lib/LockIcon';
  import SpeakerHighIcon from 'phosphor-svelte/lib/SpeakerHighIcon';
  import UsersThreeIcon from 'phosphor-svelte/lib/UsersThreeIcon';
  import XIcon from 'phosphor-svelte/lib/XIcon';

  import { onDestroy } from 'svelte';

  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { useCoreClient } from '#lib/core/context.js';
  import { createRoom } from '#lib/core/api/rooms.js';
  import { loadE2eePolicy } from '#lib/deployment/e2ee-policy.svelte.js';
  import { i18n } from '#lib/i18n.js';
  import { isUserId } from '#lib/guards.js';
  import type { JoinRuleView, RoomKind, RoomVersionsView } from '#src/generated/protocol';
  import { roomPathParamFromId, useRoomList } from '#lib/rooms/room-list.svelte.js';
  import Alert from '#lib/ui/primitives/Alert.svelte';
  import Button from '#lib/ui/primitives/Button.svelte';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';
  import FormField from '#lib/ui/primitives/FormField.svelte';
  import OptionCards from '#lib/ui/primitives/OptionCards.svelte';
  import Select from '#lib/ui/primitives/Select.svelte';
  import Switch from '#lib/ui/primitives/Switch.svelte';
  import TextArea from '#lib/ui/primitives/TextArea.svelte';
  import TextInput from '#lib/ui/primitives/TextInput.svelte';
  import { isComposingKey } from '#lib/ui/shortcuts/binding.js';

  import { UserDirectoryLookup } from '../members/user-directory-lookup.svelte.js';
  import UserSuggestionList from '../members/UserSuggestionList.svelte';
  import { additionalCreatorsSupported } from '../settings/room-upgrade';
  import { validateRoomAliasLocalpart, type RoomAliasLocalpartError } from './room-alias-localpart';

  type PrivateJoinRule = Exclude<JoinRuleView, 'public'>;

  interface Props {
    /** Preselects the parent space, so creating from inside a space stays there. */
    parentSpaceId?: string | null;
    mode?: 'all' | 'room' | 'space';
  }

  let { parentSpaceId = null, mode = 'all' }: Props = $props();
  const core = useCoreClient();
  const roomList = useRoomList();

  let name = $state('');
  let topic = $state('');
  let kind = $state<RoomKind>('text');
  let access = $state<'private' | 'public'>('private');
  const policy = loadE2eePolicy(core);
  let encryptedChoice = $state<boolean | null>(null);
  let encrypted = $derived(encryptedChoice ?? policy.current.defaultEncrypted);
  // `parentSpaceId` arrives once the room list has loaded, so the field follows
  // it until the user picks something else.
  let parentChoice = $state<string | null>(null);
  let parentSpace = $derived(
    mode === 'all' ? (parentChoice ?? parentSpaceId ?? '') : (parentSpaceId ?? '')
  );
  let joinRuleChoice = $state<PrivateJoinRule>('invite');
  let alias = $state('');
  let roomVersionChoice = $state('');
  let federate = $state(true);
  let inviteAsDirect = $state(false);
  let roomVersions = $state.raw<RoomVersionsView | null>(null);
  let creatorDraft = $state('');
  let creators = $state.raw<string[]>([]);
  let creatorError = $state<string | null>(null);
  const directory = new UserDirectoryLookup(core);
  let inviteDraft = $state('');
  let invites = $state.raw<string[]>([]);
  let inviteInvalid = $state(false);
  let submitting = $state(false);
  let failed = $state(false);

  let spaces = $derived(
    roomList.rooms.filter((room) => room.room_kind === 'space' && room.state === 'joined')
  );
  let effectiveKind = $derived(mode === 'space' ? 'space' : kind);
  let canInviteAsDirect = $derived(effectiveKind !== 'space' && invites.length > 0);
  let encryptable = $derived(access === 'private');
  let parentSpaceSummary = $derived(spaces.find((space) => space.room_id === parentSpace) ?? null);
  let knockSupported = $derived(roomList.rooms.some((room) => room.supports_knock));
  let restrictedSupported = $derived(parentSpaceSummary?.supports_restricted ?? false);
  let knockRestrictedSupported = $derived(parentSpaceSummary?.supports_knock_restricted ?? false);
  let effectiveJoinRule: PrivateJoinRule = $derived.by(() => {
    if (joinRuleChoice === 'knock' && !knockSupported) return 'invite';
    if (joinRuleChoice === 'restricted' && !restrictedSupported) return 'invite';
    if (joinRuleChoice === 'knock_restricted' && !knockRestrictedSupported) return 'invite';
    return joinRuleChoice;
  });
  let joinRuleToSend: JoinRuleView | null = $derived(
    access === 'public' || effectiveJoinRule === 'invite' ? null : effectiveJoinRule
  );
  let aliasTrimmed = $derived(alias.trim());
  let aliasError: RoomAliasLocalpartError | null = $derived(
    access === 'public' && aliasTrimmed !== '' ? validateRoomAliasLocalpart(aliasTrimmed) : null
  );
  let aliasToSend = $derived(access === 'public' && aliasTrimmed !== '' ? aliasTrimmed : null);
  let effectiveRoomVersion = $derived(roomVersionChoice || roomVersions?.default || '');
  let allowCreators = $derived(additionalCreatorsSupported(effectiveRoomVersion));
  let versionItems = $derived([
    {
      value: '',
      label: roomVersions
        ? i18n.t('room.createVersionDefault', { version: roomVersions.default })
        : i18n.t('room.createVersionDefaultUnknown'),
    },
    ...(roomVersions?.available ?? []).map((entry) => ({
      value: entry.id,
      label: entry.stable ? entry.id : i18n.t('room.createVersionUnstable', { version: entry.id }),
    })),
  ]);
  let suggestionList = $state<UserSuggestionList>();
  let suggestions = $derived(
    directory.results.filter(
      (entry) => entry.user_id !== inviteDraft.trim() && !invites.includes(entry.user_id)
    )
  );
  let canSubmit = $derived(name.trim() !== '' && aliasError === null && !submitting);

  $effect(() => {
    let cancelled = false;
    core.rpc.rooms
      .versions()
      .then((result) => {
        if (!cancelled) roomVersions = result;
      })
      .catch((error: unknown) => {
        if (!cancelled) console.warn('[sable room] room versions unavailable', error);
      });
    return () => {
      cancelled = true;
    };
  });

  onDestroy(() => {
    directory.cancel();
  });

  function aliasErrorMessageKey(error: RoomAliasLocalpartError): string {
    switch (error) {
      case 'empty':
        return 'room.createAliasInvalidEmpty';
      case 'colon':
        return 'room.createAliasInvalidColon';
      case 'whitespace':
        return 'room.createAliasInvalidWhitespace';
      case 'control':
        return 'room.createAliasInvalidControl';
    }
  }

  function joinRuleHint(keyStem: string): string {
    return parentSpaceSummary
      ? i18n.t(`room.${keyStem}Hint`, {
          space: parentSpaceSummary.name ?? parentSpaceSummary.room_id,
        })
      : i18n.t('room.createJoinRuleRequiresSpace');
  }

  function setInviteDraft(next: string): void {
    inviteDraft = next;
    directory.search(next.trim());
  }

  function addInvite(candidate = inviteDraft.trim()): void {
    if (candidate === '') return;
    if (!isUserId(candidate)) {
      inviteInvalid = true;
      return;
    }
    inviteInvalid = false;
    if (!invites.includes(candidate)) invites = [...invites, candidate];
    setInviteDraft('');
  }

  function removeInvite(userId: string): void {
    invites = invites.filter((invite) => invite !== userId);
  }

  function onInviteKeydown(event: KeyboardEvent): void {
    if (isComposingKey(event) || suggestionList?.handleKey(event)) return;
    if (event.key !== 'Enter') return;
    // Enter adds the invite; the form must not submit.
    event.preventDefault();
    addInvite();
  }

  function addCreator(): void {
    const userId = creatorDraft.trim();
    if (!userId) return;
    document.getElementById('create-room-creator')?.focus();
    if (!isUserId(userId)) {
      creatorError = 'common.userIdFormatHint';
      return;
    }
    if (userId === core.session?.user_id) {
      creatorError = 'room.createCreatorSelf';
      return;
    }
    if (!creators.includes(userId)) creators = [...creators, userId];
    creatorError = null;
    creatorDraft = '';
  }

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!canSubmit) return;

    submitting = true;
    failed = false;
    const additionalCreators = allowCreators ? creators : [];
    const roomVersion = additionalCreators.length
      ? effectiveRoomVersion
      : roomVersionChoice || null;
    try {
      const roomId = await createRoom(core.rpc, {
        name: name.trim(),
        topic: topic.trim() === '' ? null : topic.trim(),
        kind: effectiveKind,
        public: access === 'public',
        encrypted: encryptable && encrypted && !(await core.e2eePolicy()).forceDisabled,
        // A `$state` array is a Proxy, which postMessage cannot clone.
        invite: [...invites],
        additional_creators: additionalCreators,
        parent_space: parentSpace === '' ? null : parentSpace,
        alias: aliasToSend,
        room_version: roomVersion,
        join_rule: joinRuleToSend,
        federate,
        is_direct: inviteAsDirect && canInviteAsDirect,
      });
      const target = roomPathParamFromId(roomId);
      if (effectiveKind === 'space') {
        await goto(resolve('/(app)/space/[spaceId]', { spaceId: target }));
      } else if (parentSpace !== '') {
        // A child opens inside its space, so the rail and room list stay put.
        await goto(
          resolve('/(app)/space/[spaceId]/[roomId]', {
            spaceId: roomPathParamFromId(parentSpace),
            roomId: target,
          })
        );
      } else if (inviteAsDirect && canInviteAsDirect) {
        await goto(resolve('/(app)/direct/[roomId]', { roomId: target }));
      } else {
        await goto(resolve('/(app)/rooms/[roomId]', { roomId: target }));
      }
    } catch (error) {
      console.warn('[sable room] create failed', error);
      failed = true;
    } finally {
      submitting = false;
    }
  }
</script>

<form class="create-room" onsubmit={submit}>
  <FormField fieldId="create-room-name" label={i18n.t('room.createNameLabel')}>
    <TextInput
      id="create-room-name"
      bind:value={name}
      required
      autocomplete="off"
      placeholder={i18n.t('room.createNamePlaceholder')}
    />
  </FormField>

  <FormField fieldId="create-room-topic" label={i18n.t('room.createTopicLabel')}>
    <TextArea
      id="create-room-topic"
      bind:value={topic}
      placeholder={i18n.t('room.createTopicPlaceholder')}
    />
    <p class="hint">{i18n.t('room.createTopicHint')}</p>
  </FormField>

  {#if mode === 'space'}
    <p class="hint">{i18n.t('room.createSpaceDescription')}</p>
  {:else}
    <div class="field">
      <span class="field-label">{i18n.t('room.createKindLabel')}</span>
      <OptionCards
        label={i18n.t('room.createKindLabel')}
        value={kind}
        onSelect={(next: RoomKind) => {
          kind = next;
        }}
        options={[
          {
            value: 'text',
            label: i18n.t('room.createKindRoom'),
            hint: i18n.t('room.createKindRoomHint'),
            icon: ChatsIcon,
          },
          {
            value: 'voice',
            label: i18n.t('common.voiceRoom'),
            hint: i18n.t('room.createKindVoiceHint'),
            icon: SpeakerHighIcon,
          },
          {
            value: 'forum',
            label: i18n.t('room.createKindForum'),
            badge: { label: i18n.t('common.experimental'), variant: 'warning' },
            hint: i18n.t('room.createKindForumHint'),
            icon: ChatsTeardropIcon,
          },
          {
            value: 'calendar',
            label: i18n.t('room.createKindCalendar'),
            hint: i18n.t('room.createKindCalendarHint'),
            icon: CalendarDotsIcon,
          },
          ...(mode === 'all'
            ? [
                {
                  value: 'space' as const,
                  label: i18n.t('room.createKindSpace'),
                  hint: i18n.t('room.createKindSpaceHint'),
                  icon: UsersThreeIcon,
                },
              ]
            : []),
        ]}
      />
    </div>
  {/if}

  {#if mode === 'all' && spaces.length > 0}
    <FormField fieldId="create-room-parent" label={i18n.t('room.createParentLabel')}>
      <Select
        id="create-room-parent"
        value={parentSpace}
        items={[
          { value: '', label: i18n.t('room.createParentNone') },
          ...spaces.map((space) => ({ value: space.room_id, label: space.name ?? space.room_id })),
        ]}
        onValueChange={(value: string) => {
          parentChoice = value;
        }}
      />
    </FormField>
  {/if}

  <div class="field">
    <span class="field-label">{i18n.t('room.createAccessLabel')}</span>
    <OptionCards
      label={i18n.t('room.createAccessLabel')}
      value={access}
      onSelect={(next: 'private' | 'public') => {
        access = next;
      }}
      options={[
        {
          value: 'private',
          label: i18n.t('room.createAccessPrivate'),
          hint: i18n.t('room.createAccessPrivateHint'),
          icon: LockIcon,
        },
        {
          value: 'public',
          label: i18n.t('room.createAccessPublic'),
          hint: i18n.t('room.createAccessPublicHint'),
          icon: GlobeIcon,
        },
      ]}
    />
  </div>

  {#if access === 'private'}
    <div class="field">
      <span class="field-label">{i18n.t('room.createJoinRuleLabel')}</span>
      <OptionCards
        label={i18n.t('room.createJoinRuleLabel')}
        value={effectiveJoinRule}
        onSelect={(next: PrivateJoinRule) => {
          joinRuleChoice = next;
        }}
        options={[
          {
            value: 'invite',
            label: i18n.t('room.createJoinRuleInvite'),
            hint: i18n.t('room.createAccessPrivateHint'),
          },
          {
            value: 'knock',
            label: i18n.t('common.askToJoin'),
            hint: i18n.t('room.createJoinRuleKnockHint'),
            disabled: !knockSupported,
          },
          {
            value: 'restricted',
            label: i18n.t('room.createJoinRuleRestricted'),
            hint: joinRuleHint('createJoinRuleRestricted'),
            disabled: !restrictedSupported,
          },
          {
            value: 'knock_restricted',
            label: i18n.t('room.createJoinRuleKnockRestricted'),
            hint: joinRuleHint('createJoinRuleKnockRestricted'),
            disabled: !knockRestrictedSupported,
          },
        ]}
      />
    </div>
  {/if}

  {#if access === 'public'}
    <FormField fieldId="create-room-alias" label={i18n.t('room.createAliasLabel')}>
      <TextInput
        id="create-room-alias"
        bind:value={alias}
        autocomplete="off"
        placeholder={i18n.t('room.createAliasPlaceholder')}
        aria-invalid={aliasError !== null}
      />
      {#if aliasError}
        <p class="error">{i18n.t(aliasErrorMessageKey(aliasError))}</p>
      {:else}
        <p class="hint">{i18n.t('room.createAliasHint')}</p>
      {/if}
    </FormField>
  {/if}

  {#if !policy.current.forceDisabled}
    <div class="row">
      <div class="row-text">
        <span class="field-label">{i18n.t('common.endToEndEncryption')}</span>
        <p class="hint">
          {encryptable
            ? i18n.t('room.createEncryptionHint')
            : i18n.t('room.createEncryptionUnavailable')}
        </p>
      </div>
      <Switch
        checked={encryptable && encrypted}
        disabled={!encryptable}
        label={i18n.t('common.endToEndEncryption')}
        onCheckedChange={(next: boolean) => {
          encryptedChoice = next;
        }}
      />
    </div>
  {/if}

  <details class="advanced">
    <summary>{i18n.t('room.createAdvancedLabel')}</summary>
    <div class="advanced-content">
      <div class="row">
        <div class="row-text">
          <span class="field-label">{i18n.t('room.createFederationLabel')}</span>
          <p class="hint">{i18n.t('room.createFederationHint')}</p>
        </div>
        <Switch
          checked={federate}
          label={i18n.t('room.createFederationLabel')}
          onCheckedChange={(next: boolean) => {
            federate = next;
          }}
        />
      </div>

      {#if canInviteAsDirect}
        <div class="row">
          <div class="row-text">
            <span class="field-label">{i18n.t('room.createInviteAsDirectLabel')}</span>
            <p class="hint">{i18n.t('room.createInviteAsDirectHint')}</p>
          </div>
          <Switch
            checked={inviteAsDirect}
            label={i18n.t('room.createInviteAsDirectLabel')}
            onCheckedChange={(next: boolean) => {
              inviteAsDirect = next;
            }}
          />
        </div>
      {/if}

      <FormField fieldId="create-room-version" label={i18n.t('room.createVersionLabel')}>
        <Select
          id="create-room-version"
          value={roomVersionChoice}
          items={versionItems}
          disabled={submitting}
          onValueChange={(value: string) => {
            roomVersionChoice = value;
          }}
        />
      </FormField>

      {#if allowCreators}
        <FormField
          fieldId="create-room-creator"
          label={i18n.t('room.upgradeCreators')}
          error={creatorError && i18n.t(creatorError)}
        >
          <p id="create-room-creator-hint" class="hint">{i18n.t('room.createCreatorsHint')}</p>
          <div class="invite-row">
            <TextInput
              id="create-room-creator"
              bind:value={creatorDraft}
              autocomplete="off"
              placeholder={i18n.t('room.createInvitePlaceholder')}
              disabled={submitting}
              aria-invalid={creatorError !== null}
              aria-describedby={
                creatorError
                  ? 'create-room-creator-hint create-room-creator-error'
                  : 'create-room-creator-hint'
              }
              oninput={() => {
                creatorError = null;
              }}
              onkeydown={(event: KeyboardEvent) => {
                if (event.key !== 'Enter' || isComposingKey(event)) return;
                event.preventDefault();
                addCreator();
              }}
            />
            <Button disabled={submitting || !creatorDraft.trim()} onclick={addCreator}>
              {i18n.t('room.createCreatorAdd')}
            </Button>
          </div>
          {#if creators.length > 0}
            <ul class="invites">
              {#each creators as creator (creator)}
                <li>
                  <span>{creator}</span>
                  <IconButton
                    variant="ghost"
                    size="small"
                    label={i18n.t('room.createCreatorRemove', { user: creator })}
                    disabled={submitting}
                    onclick={() => {
                      document.getElementById('create-room-creator')?.focus();
                      creators = creators.filter((entry) => entry !== creator);
                    }}
                  >
                    <XIcon />
                  </IconButton>
                </li>
              {/each}
            </ul>
          {/if}
        </FormField>
      {/if}
    </div>
  </details>

  <FormField fieldId="create-room-invite" label={i18n.t('common.invitePeople')}>
    <div class="invite-row">
      <TextInput
        id="create-room-invite"
        role="combobox"
        aria-expanded={suggestions.length > 0}
        aria-controls={suggestions.length > 0 ? 'create-room-invite-suggestions' : undefined}
        aria-activedescendant={suggestionList?.activeOptionId()}
        aria-autocomplete="list"
        bind:value={() => inviteDraft, setInviteDraft}
        autocomplete="off"
        placeholder={i18n.t('room.createInvitePlaceholder')}
        aria-invalid={inviteInvalid}
        onkeydown={onInviteKeydown}
      />
      <Button
        onclick={() => {
          addInvite();
        }}
      >
        {i18n.t('common.add')}
      </Button>
    </div>
    {#if suggestions.length > 0}
      <UserSuggestionList
        bind:this={suggestionList}
        id="create-room-invite-suggestions"
        entries={suggestions}
        onSelect={addInvite}
      />
    {/if}
    {#if inviteInvalid}
      <p class="error">{i18n.t('common.userIdFormatHint')}</p>
    {/if}
    {#if invites.length > 0}
      <ul class="invites">
        {#each invites as invite (invite)}
          <li>
            <span>{invite}</span>
            <IconButton
              variant="ghost"
              size="small"
              label={i18n.t('room.createInviteRemove', { user: invite })}
              onclick={() => {
                removeInvite(invite);
              }}
            >
              <XIcon />
            </IconButton>
          </li>
        {/each}
      </ul>
    {/if}
  </FormField>

  {#if failed}
    <Alert variant="critical" role="alert">{i18n.t('room.createFailed')}</Alert>
  {/if}

  <Button type="submit" variant="primary" disabled={!canSubmit} loading={submitting}>
    {effectiveKind === 'space' ? i18n.t('common.createSpace') : i18n.t('common.createRoom')}
  </Button>
</form>

<style>
  .create-room {
    display: grid;
    gap: var(--space-500);
  }

  .field {
    display: grid;
    gap: var(--space-200);
  }

  .field-label {
    font-size: var(--font-size-small);
    font-weight: var(--font-weight-medium);
    line-height: var(--line-height-heading);
  }

  .hint {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
    line-height: var(--line-height-body);
    margin: 0;
  }

  .error {
    color: var(--crit-main);
    font-size: var(--font-size-small);
    margin: 0;
  }

  .row {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-400);
    justify-content: space-between;
  }

  .row-text {
    display: grid;
    gap: var(--space-100);
    min-width: 0;
  }

  .advanced {
    border: var(--border-width) solid var(--surface-container-line);
    border-radius: var(--radii-400);
  }

  .advanced summary {
    align-items: center;
    cursor: pointer;
    display: flex;
    font-size: var(--font-size-small);
    font-weight: var(--font-weight-medium);
    min-height: 2.75rem;
    padding: var(--space-300);
  }

  .advanced-content {
    display: grid;
    gap: var(--space-500);
    padding: 0 var(--space-300) var(--space-300);
  }

  .invite-row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-300);
  }

  .invite-row :global(.text-input) {
    flex: 1;
    min-width: 0;
  }

  .invites {
    display: grid;
    gap: var(--space-100);
    list-style: none;
    margin: var(--space-200) 0 0;
    padding: 0;
  }

  .invites li {
    align-items: center;
    background: var(--surface-container);
    border-radius: var(--radius);
    color: var(--surface-on-container);
    display: flex;
    gap: var(--space-300);
    justify-content: space-between;
    padding: var(--space-100) var(--space-100) var(--space-100) var(--space-300);
  }

  .invites span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
