<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { ThreadRoots } from '#lib/rooms/thread-roots.svelte.js';
  import type { RoomListItemView } from '#src/generated/protocol';
  import type { MatrixLink } from '#lib/rooms/matrix-link.js';
  import type { RoomMemberLoader } from '#lib/rooms/room-members.svelte.js';
  import RoomAttachmentsPanel from './RoomAttachmentsPanel.svelte';
  import RoomMembersPanel from './RoomMembersPanel.svelte';
  import RoomNotificationsPanel from './RoomNotificationsPanel.svelte';
  import RoomSearchPanel from './RoomSearchPanel.svelte';
  import RoomThreadsPanel from './RoomThreadsPanel.svelte';
  import RoomWidgetsPanel from './RoomWidgetsPanel.svelte';
  import type { RoomPanels } from './room-panels.svelte.js';
  import type { RoomSession } from './room-session.svelte.js';
  import { scopedSearchQuery } from './room-navigation.js';
  import RoomPinPanel from './RoomPinPanel.svelte';

  interface Props {
    panels: RoomPanels;
    room: RoomListItemView | undefined;
    roomId: string;
    desktop: boolean;
    threads: ThreadRoots;
    memberLoader: RoomMemberLoader;
    roomSession: RoomSession;
    canManageWidgets: boolean;
    onOpenThread: (rootEventId: string) => void;
    onJump: (eventId: string) => void;
    onMatrixLink: (link: MatrixLink, anchor: HTMLAnchorElement) => void;
    onMemberProfile: (userId: string, anchor: HTMLElement) => void;
    search: Snippet<[query: string]>;
  }

  let {
    panels,
    room,
    roomId,
    desktop,
    threads,
    memberLoader,
    roomSession,
    canManageWidgets,
    onOpenThread,
    onJump,
    onMatrixLink,
    onMemberProfile,
    search,
  }: Props = $props();
</script>

{#if panels.threadsOpen}
  <RoomThreadsPanel
    {roomId}
    {threads}
    members={memberLoader.members}
    modal={!desktop}
    {onOpenThread}
    onClose={() => {
      panels.closeThreads(desktop);
    }}
  />
{/if}

{#if panels.searchOpen}
  {#key roomId}
    <RoomSearchPanel modal={!desktop} onClose={() => (panels.searchOpen = false)}>
      {@render search(scopedSearchQuery('in', room, roomId))}
    </RoomSearchPanel>
  {/key}
{/if}

{#if panels.notificationsOpen}
  {#key roomId}
    <RoomNotificationsPanel
      {roomId}
      members={memberLoader.members}
      modal={!desktop}
      {onJump}
      onClose={() => (panels.notificationsOpen = false)}
    />
  {/key}
{/if}

{#if panels.attachmentsOpen}
  <RoomAttachmentsPanel
    {roomId}
    members={memberLoader.members}
    modal={!desktop}
    {onJump}
    {onMatrixLink}
    onClose={() => (panels.attachmentsOpen = false)}
  />
{/if}
{#if panels.pinsOpen}
  <RoomPinPanel
    {roomId}
    members={memberLoader.members}
    canPin={roomSession.permissions?.can_pin ?? false}
    {onJump}
    modal={!desktop}
    onClose={() => (panels.pinsOpen = false)}
  />
{/if}

<RoomMembersPanel {panels} {roomId} {desktop} {memberLoader} {roomSession} {onMemberProfile} />

<RoomWidgetsPanel
  {panels}
  {roomId}
  {desktop}
  {memberLoader}
  {roomSession}
  canManage={canManageWidgets}
/>
