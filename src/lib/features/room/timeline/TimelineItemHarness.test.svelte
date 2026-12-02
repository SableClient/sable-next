<script lang="ts">
  import { untrack, type ComponentProps } from 'svelte';

  import { useCoreClient } from '#lib/core/context.js';
  import { provideRecentReactions, RecentReactions } from '#lib/emoji/recents.svelte.js';
  import TooltipProvider from '#lib/ui/primitives/TooltipProvider.svelte';
  import { provideRoomCosmetics, type RoomCosmetics } from '#lib/rooms/room-cosmetics.svelte.js';

  import {
    Bookmarks,
    provideBookmarks,
    type BookmarkCommands,
  } from '#lib/rooms/bookmarks.svelte.js';
  import {
    PinnedEvents,
    providePinnedEvents,
    type PinnedEventCommands,
  } from './pinned-events.svelte.js';
  import MessageContextMenu from '../messages/MessageContextMenu.svelte';
  import { OpenMessageMenu, provideMessageMenu } from '../messages/message-menu-open.svelte.js';
  import MessageDialogHost from '../messages/MessageDialogHost.svelte';
  import { MessageDialogs, provideMessageDialogs } from '../messages/message-dialogs.svelte.js';
  import {
    provideMessageSelection,
    type MessageSelection,
  } from '../messages/message-selection.svelte.js';
  import TimelineItem from './TimelineItem.svelte';
  import { provideSenderRoles, type SenderRole } from '../members/sender-roles.js';
  import MemberIdentityRow from '../members/MemberIdentityRow.svelte';

  interface Props {
    core: PinnedEventCommands & BookmarkCommands;
    item: ComponentProps<typeof TimelineItem>;
    readers?: readonly string[];
    showItem?: boolean;
    roles?: Record<string, SenderRole>;
    cosmetics?: RoomCosmetics;
    memberUserId?: string;
    selection?: MessageSelection;
  }

  let {
    core,
    item,
    readers,
    showItem = true,
    roles,
    cosmetics,
    memberUserId,
    selection,
  }: Props = $props();

  const roomCosmetics = untrack(() => cosmetics);
  if (roomCosmetics) provideRoomCosmetics(roomCosmetics);

  const messageSelection = untrack(() => selection);
  if (messageSelection) provideMessageSelection(messageSelection);

  const senderRoles = untrack(() => roles);
  if (senderRoles) provideSenderRoles((userId) => senderRoles[userId] ?? null);

  provideRecentReactions(new RecentReactions(useCoreClient()));
  providePinnedEvents(new PinnedEvents(untrack(() => core)));
  provideBookmarks(new Bookmarks(untrack(() => core)));
  const dialogs = provideMessageDialogs(new MessageDialogs());
  const messageMenu = provideMessageMenu(new OpenMessageMenu());
  let events = $derived({
    get: (eventId: string) => (item.item.event_id === eventId ? item.item : null),
  });
</script>

<TooltipProvider>
  {#if showItem}
    <TimelineItem {...item} />
  {/if}
  {#if memberUserId}
    <MemberIdentityRow userId={memberUserId} members={item.members ?? []} />
  {/if}
  <MessageContextMenu menu={messageMenu} />
  <MessageDialogHost
    {dialogs}
    {events}
    roomId={item.roomId}
    members={item.members}
    currentUserId={item.currentUserId}
    readers={readers ? () => readers : undefined}
    canRedactOwn={item.canRedactOwn}
    canRedactOthers={item.canRedactOthers}
    onMatrixLink={item.onMatrixLink}
    onSenderProfile={item.onSenderProfile}
    onToggleReaction={item.onToggleReaction}
    onReply={item.onReply}
    onOpenThread={item.onOpenThread}
    onDelete={item.onDelete}
  />
</TooltipProvider>
