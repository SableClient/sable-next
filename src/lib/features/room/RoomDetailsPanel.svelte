<script lang="ts">
  import { i18n } from '#lib/i18n.ts';
  import { redact } from '#lib/privacy/redact.js';
  import BackIcon from 'phosphor-svelte/lib/CaretLeftIcon';
  import DialogFrame from '#lib/ui/primitives/DialogFrame.svelte';
  import PanelHeader from '#lib/ui/primitives/PanelHeader.svelte';
  import PanelHeaderButton from '#lib/ui/primitives/PanelHeaderButton.svelte';
  import type {
    MatrixLink,
    MembershipView,
    MemberView,
    RoomListItemView,
    RoomRulesView,
  } from '#src/generated/protocol';
  import Avatar from '#lib/ui/primitives/Avatar.svelte';
  import { roomIconComponent } from '#lib/ui/primitives/room-icon.ts';
  import StatusBadge from '#lib/ui/primitives/StatusBadge.svelte';
  import { scrollHint } from '#lib/ui/scroll-hint.ts';
  import { isComposingKey } from '#lib/ui/shortcuts/binding.js';
  import { topicToHtml } from '#lib/model/model.ts';
  import FormattedBody from './messages/FormattedBody.svelte';
  import BottomSheet from '#lib/ui/primitives/BottomSheet.svelte';
  import Tabs from '#lib/ui/Tabs.svelte';
  import type { RoomPanels } from './room-panels.svelte';
  import type { RoomMemberLoader } from '#lib/rooms/room-members.svelte.ts';
  import { useCoreClient } from '#lib/core/context.ts';
  import type { RoomSession } from './room-session.svelte';
  import MemberList from './members/MemberList.svelte';
  import RoomMediaAttachments from './media/RoomMediaAttachments.svelte';
  import RoomFileAttachments from './media/RoomFileAttachments.svelte';
  import RoomLinkAttachments from './media/RoomLinkAttachments.svelte';
  import MagnifyingGlassIcon from 'phosphor-svelte/lib/MagnifyingGlassIcon';
  import ThreadList from './conversation/ThreadList.svelte';
  import RoomNotifications from './RoomNotifications.svelte';
  import WidgetList from '../widgets/WidgetList.svelte';
  import type { MembershipFilter } from '#lib/rooms/member-listing.ts';
  import MemberListControls from './members/MemberListControls.svelte';
  import RoomNotificationsControls from './RoomNotificationsControls.svelte';
  import RoomPinList from './RoomPinList.svelte';
  import RoomDetailsMenu from './RoomDetailsMenu.svelte';
  import WidgetView from '../widgets/WidgetView.svelte';

  interface Props {
    panels: RoomPanels;
    open: boolean;
    room: RoomListItemView;
    roomSession: RoomSession;
    memberLoader: RoomMemberLoader;
    rules: RoomRulesView | null;
    rulesSourceName: string | null;
    onMatrixLink: (link: MatrixLink, anchor: HTMLAnchorElement) => void;
    onMemberProfile: (userId: string, anchor: HTMLElement) => void;
    onJump: (eventId: string) => void;
    onMarkRead: () => void;
    onMarkUnread: () => void;
    onInvite: () => void;
    onSettings: () => void;
    onReport: () => void;
    onLeave: () => void;
    onSearch: () => void;
    onJumpToTime: () => void;
    onOpenThread: (rootEventId: string) => void;
  }

  let {
    open = $bindable(),
    room,
    roomSession,
    memberLoader,
    rules,
    rulesSourceName,
    onMatrixLink,
    onMemberProfile,
    onJump,
    onMarkRead,
    onMarkUnread,
    onInvite,
    onLeave,
    onReport,
    onSearch,
    onSettings,
    onJumpToTime,
    onOpenThread,
  }: Props = $props();

  const core = useCoreClient();
  const rulesHeading = $derived(
    i18n.t('room.rulesHeading', { name: rulesSourceName ?? room.name })
  );

  let memberSearch = $state('');
  let memberFilter = $state<MembershipFilter>('join');
  let notificationQuery = $state('');
  let notificationFilter = $state<'all' | 'mentions'>('all');

  let ownMember = $derived(
    memberLoader.members.find((member) => member.user_id === core.session?.user_id) ?? null
  );
  let drawerMembers = $derived(memberLoader.roomId === room.room_id ? memberLoader.members : []);
  let membersLoading = $derived(memberLoader.roomId !== room.room_id || memberLoader.loading);

  function loadMembership(membership: MembershipView): Promise<MemberView[]> {
    return core.rpc.members.list({ room_id: room.room_id, memberships: [membership] });
  }

  let topicExpanded = $state(false);
  let actionMenuOpen = $state(false);
  let tab = $state('members');
  let activeWidgetId = $state<string | null>(null);
  let activeWidget = $derived(
    roomSession.widgets.find((widget) => widget.id === activeWidgetId) ?? null
  );

  function jump(eventId: string): void {
    open = false;
    onJump(eventId);
  }
</script>

{#snippet rulesView()}
  {#if rules}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div
      class="rules-body"
      role="region"
      aria-label={i18n.t('room.rulesText')}
      tabindex="0"
      {@attach scrollHint}
    >
      <h1>{rulesHeading}</h1>
      <FormattedBody html={rules.html ?? ''} {onMatrixLink} />
    </div>
  {/if}
{/snippet}

{#snippet members()}
  <div class="member-list">
    <div class="controls">
      <MemberListControls bind:search={memberSearch} bind:filter={memberFilter} membership />
    </div>
    <div class="members" {@attach scrollHint}>
      <MemberList
        roomId={room.room_id}
        members={drawerMembers}
        loading={membersLoading}
        powerTags={roomSession.powerTags}
        alwaysListedFrom={roomSession.alwaysListedFrom}
        search={memberSearch}
        filter={memberFilter}
        {loadMembership}
        {onMemberProfile}
      />
    </div>
  </div>
{/snippet}

{#snippet pins()}
  <RoomPinList roomId={room.room_id} members={drawerMembers} canPin={false} onJump={jump} />
{/snippet}

{#snippet threads()}
  <ThreadList roomId={room.room_id} members={drawerMembers} {onOpenThread} />
{/snippet}

{#snippet notifications()}
  <div class="notifications">
    <div class="controls">
      <RoomNotificationsControls bind:filter={notificationFilter} bind:query={notificationQuery} />
    </div>
    <RoomNotifications
      roomId={room.room_id}
      members={drawerMembers}
      onJump={jump}
      filter={notificationFilter}
      query={notificationQuery}
    />
  </div>
{/snippet}

{#snippet media()}
  <RoomMediaAttachments roomId={room.room_id} members={drawerMembers} onJump={jump} />
{/snippet}

{#snippet files()}
  <RoomFileAttachments roomId={room.room_id} members={drawerMembers} onJump={jump} />
{/snippet}

{#snippet links()}
  <RoomLinkAttachments roomId={room.room_id} members={drawerMembers} onJump={jump} />
{/snippet}

{#snippet widgets()}
  {#if activeWidget && ownMember}
    <WidgetView
      widget={activeWidget}
      vars={{
        roomId: room.room_id,
        userId: ownMember.user_id,
        displayName: ownMember.display_name ?? '',
        avatarUrl: ownMember.avatar_url ?? '',
      }}
      onClose={() => {
        activeWidgetId = null;
      }}
    />
  {:else}
    <WidgetList
      roomId={room.room_id}
      widgets={roomSession.widgets}
      onOpen={(id) => {
        activeWidgetId = id;
      }}
    />
  {/if}
{/snippet}

<DialogFrame bind:open variant="drawer" label={room.display_name}>
  <aside class="details">
    <PanelHeader>
      {#snippet prefix()}
        <PanelHeaderButton
          class="back-button"
          label={i18n.t('common.back')}
          onclick={() => (open = false)}
        >
          <BackIcon />
        </PanelHeaderButton>
      {/snippet}
      {#snippet suffix()}
        <PanelHeaderButton label={i18n.t('common.searchMessages')} onclick={onSearch}>
          <MagnifyingGlassIcon />
        </PanelHeaderButton>
        <RoomDetailsMenu
          {room}
          {roomSession}
          bind:open={actionMenuOpen}
          {onMarkRead}
          {onMarkUnread}
          {onInvite}
          {onSettings}
          {onJumpToTime}
          {onReport}
          {onLeave}
        />
      {/snippet}
    </PanelHeader>
    <div class="content">
      <div class="room-info">
        <div class="info-header">
          <div class="avatar">
            <Avatar
              id={room.room_id}
              src={room.avatar_url}
              openable={true}
              name={room.display_name}
              size="medium"
            >
              {const Icon = $derived(
                roomIconComponent({
                  roomKind: room.room_kind,
                  joinRule: room.join_rule,
                  hasParent: false,
                })
              )}
              <Icon />
            </Avatar>
          </div>
          <h1 class="title">
            {room.display_name}
          </h1>
          {#if room.canonical_alias}
            <span class="subtitle">
              {redact(room.canonical_alias)}
            </span>
          {/if}
          <div class="room-badges">
            {#if room.join_rule === 'public'}
              <StatusBadge variant="primary" label="Public" />
            {/if}
            {#if room.encrypted}
              <StatusBadge variant="success" label="Encrypted" />
            {:else}
              <StatusBadge variant="neutral" label="Not encrypted" />
            {/if}
            {#if room.is_direct}
              <StatusBadge variant="secondary" label="Direct message" />
            {/if}
          </div>
        </div>
        {#if room.topic}
          <div
            class="topic-container preview"
            role="button"
            tabindex="0"
            onclick={(event) => {
              if (event.target instanceof Element && event.target.closest('a')) return;
              topicExpanded = true;
            }}
            onkeydown={(event) => {
              if (isComposingKey(event) || event.target !== event.currentTarget) return;
              if (event.key !== 'Enter' && event.key !== ' ') return;
              event.preventDefault();
              topicExpanded = true;
            }}
          >
            <div class="topic" {@attach scrollHint}>
              <FormattedBody html={room.topic_html ?? topicToHtml(room.topic)} {onMatrixLink} />
            </div>
          </div>
          <BottomSheet
            contentInset={false}
            bind:open={topicExpanded}
            label={i18n.t('room.topicTitle')}
            closeLabel={i18n.t('common.close')}
          >
            <div class="topic-container sheet">
              <div class="topic" {@attach scrollHint}>
                <FormattedBody html={room.topic_html ?? topicToHtml(room.topic)} {onMatrixLink} />
              </div>
            </div>
          </BottomSheet>
        {/if}
      </div>
      <div class="tabs">
        <Tabs
          bind:value={tab}
          tabs={[
            rules && {
              label: i18n.t('room.rulesTitle'),
              value: 'rules',
              body: rulesView,
            },
            {
              label: i18n.t('room.detailsMembersTitle'),
              value: 'members',
              body: members,
            },
            {
              label: i18n.t('room.detailsPinsTitle'),
              value: 'pins',
              body: pins,
            },
            {
              label: i18n.t('timeline.threadsTitle'),
              value: 'threads',
              body: threads,
            },
            {
              label: i18n.t('room.detailsNotificationsTitle'),
              value: 'notifications',
              body: notifications,
            },
            {
              label: i18n.t('room.detailsMediaTitle'),
              value: 'media',
              body: media,
            },
            {
              label: i18n.t('room.detailsFilesTitle'),
              value: 'files',
              body: files,
            },
            {
              label: i18n.t('room.detailsLinksTitle'),
              value: 'links',
              body: links,
            },
            {
              label: i18n.t('room.detailsWidgetsTitle'),
              value: 'widgets',
              body: widgets,
            },
          ]}
        />
      </div>
    </div>
  </aside>
</DialogFrame>

<style>
  .details {
    background: var(--surface-container);
    display: flex;
    flex-direction: column;
    height: 100%;
    width: 100%;
  }

  .content {
    display: flex;
    flex: 1;
    flex-direction: column;
  }

  .room-info {
    padding: var(--space-300) var(--space-400);
  }

  .info-header {
    display: grid;
    gap: var(--space-050) var(--space-300);
    grid-template-columns: min-content auto;

    .avatar {
      grid-column: 1;
      grid-row: 1 / 3;
    }

    .title {
      font-size: var(--font-size-heading);
      grid-column: 2;
      grid-row: 1;
      line-height: var(--line-height-heading);
      margin: 0;
    }

    .title:last-child {
      align-self: center;
      grid-column: 2;
      grid-row: 1 / 3;
    }

    .subtitle {
      color: var(--sec-main);
      grid-column: 2;
      grid-row: 2;

      /* line-height: var(--line-height-heading); */
    }

    .room-badges {
      grid-column: 2;
      grid-row: 2;
    }

    .subtitle + .room-badges {
      grid-row: 3;
    }
  }

  .topic {
    max-height: 60vh;
    overflow-wrap: anywhere;
    overflow-y: auto;
    padding: 0 var(--space-300);

    :global(.formatted-body) {
      margin: var(--space-300) 0;
    }
  }

  .topic-container {
    background-color: var(--bg-container);
    border-bottom: var(--border);
    border-top: var(--border);
    display: block;
    margin: 0;
    padding: 0;
    text-align: start;

    --border: var(--border-width) solid var(--bg-container-line);

    &.preview {
      border-inline-end: var(--border);
      border-inline-start: var(--border);
      border-radius: var(--radius);
      margin-top: var(--space-300);
      width: 100%;
    }

    &.preview:active {
      background-color: var(--bg-container-active);
    }

    &.preview .topic {
      max-height: 15vh;
      overflow-y: clip;
    }

    &.preview :global(.formatted-body) {
      user-select: none;
    }

    &.sheet {
      margin-top: var(--control-height-large);
    }
  }

  .tabs {
    flex: 1;
  }

  .tabs :global(.tabs-track) {
    background-color: var(--bg-container);
    color: var(--bg-on-container);
  }

  .member-list {
    display: flex;
    flex-direction: column;
    height: 100%;

    .members {
      overflow-y: auto;
    }
  }

  .member-list,
  .notifications {
    .controls {
      background-color: var(--bg-container);
      border-bottom: var(--border-width) solid var(--bg-container-line);
      padding: var(--space-400);
    }
  }

  .notifications {
    .controls {
      display: flex;
      flex-direction: column;
      row-gap: var(--space-300);
    }
  }

  .rules-body {
    height: 100%;
    overflow-y: auto;
    padding: var(--space-400);
    width: 100%;

    h1 {
      font-size: var(--font-size-heading);
      margin-bottom: var(--space-400);
      margin-top: 0;
      position: relative;
      width: fit-content;
    }

    h1::after {
      background: var(--primary-main-line);
      bottom: calc(0px - var(--space-200));
      content: '';
      height: var(--border-width);
      inset-inline-start: 0;
      position: absolute;
      width: 30%;
    }
  }
</style>
