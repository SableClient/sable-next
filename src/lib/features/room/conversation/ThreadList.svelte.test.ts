// @vitest-environment happy-dom

import { screen, within } from '@testing-library/svelte';
import { renderWithTooltips } from '#lib/test-support/render-with-tooltips.js';
import { userEvent } from '@testing-library/user-event';
import { tick } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';

import type { CoreEvent, ThreadsChange, TimelineItemView } from '#src/generated/protocol';

vi.mock('#lib/core/context.js');

vi.mock('#lib/rooms/room-list.svelte.js', () => ({
  useRoomList: () => ({ rooms: [] }),
}));

vi.mock('#lib/personas/personas.svelte.js', () => ({
  usePersonaStore: () => ({ personas: [], load: () => Promise.resolve() }),
}));

vi.mock('#lib/rooms/presence.svelte.js', async () => ({
  ...(await vi.importActual<typeof import('#lib/rooms/presence.svelte.js')>(
    '#lib/rooms/presence.svelte.js'
  )),
  usePresenceStore: () => ({ get: () => null }),
}));

vi.mock('#lib/rooms/bookmarks.svelte.js', () => ({
  useBookmarks: () => ({ has: () => false }),
}));

vi.mock('../messages/event-items.svelte.js', () => ({
  useEventItems: () => ({ get: () => undefined }),
}));

vi.mock('../messages/message-scope.svelte.js', async () => {
  const { PinnedEvents } = await vi.importActual<
    typeof import('../timeline/pinned-events.svelte.js')
  >('../timeline/pinned-events.svelte.js');
  const pinned = new PinnedEvents({
    pinnedEvents: () => Promise.resolve([]),
    setPinned: () => Promise.resolve([]),
  });
  return {
    useRoomScopes: () => ({ acquire: () => ({ cosmetics: null, pinned, release: vi.fn() }) }),
  };
});

import { core } from '#lib/core/__mocks__/context.js';
import { withRowFields } from '#lib/features/room/timeline/row-fixtures.js';
import { clearThreadRepliesCache } from '#lib/rooms/thread-replies.js';

import ThreadList from './ThreadList.svelte';

const status = { loading: false, failed: false, has_more: false };

/** Opens the list with `roots` and returns a function that pushes later changes. */
function serveThreads(roots: TimelineItemView[], hasMore = false) {
  let emit: (event: CoreEvent) => void = () => {};
  core.subscribeEvents.mockImplementation((listener) => {
    emit = listener;
    return () => {};
  });
  core.rpc.timeline.subscribeThreads.mockResolvedValueOnce({
    subscription: 1,
    roots,
    status: { ...status, has_more: hasMore },
  });
  return (change: Partial<ThreadsChange>) => {
    emit({
      type: 'threads_view_diff',
      subscription: 1,
      change: { roots: [], latest: [], unread: null, receipts: null, status, ...change },
    });
  };
}

afterEach(() => {
  clearThreadRepliesCache();
  core.profile.mockReturnValue(null);
  core.subscribeEvents.mockReset();
  core.subscribeEvents.mockReturnValue(() => {});
  core.rpc.messages.eventReactions.mockReset();
  core.rpc.messages.eventReactions.mockResolvedValue([]);
  vi.unstubAllGlobals();
});

function root(id: string, body: string): TimelineItemView {
  return withRowFields({
    id,
    event_id: id,
    transaction_id: null,
    send_state: null,
    sender: '@ana:example.org',
    sender_name: 'Ana',
    sender_avatar: null,
    timestamp: 0,
    content: {
      kind: 'message',
      body,
      html: body,
      msgtype: 'text',
      edited: false,
      jumbo: null,
    },
    in_reply_to: null,
    thread_root: null,
    thread_summary: null,
    reactions: [],
    is_own: false,
    read_by: [],
    read_timestamps: {},
    per_message_profile: null,
    bundled_link_previews: [],
    link_previews_removed: null,
    shared_by: null,
    redacted_on_ban: null,
    mention: 'none',
    forwarded: null,
    forum_title: null,
    shield: null,
  });
}

const rows = () => within(screen.getByRole('list')).getAllByRole('listitem');

test('lists thread roots page by page and opens the one picked', async () => {
  const user = userEvent.setup();
  const push = serveThreads([root('$a', 'First topic')], true);
  core.rpc.timeline.loadThreads.mockImplementationOnce(() => {
    push({ roots: [{ op: 'push_back', value: root('$b', 'Second topic') }] });
    return Promise.resolve(null);
  });
  const onOpenThread = vi.fn();
  renderWithTooltips(ThreadList, {
    roomId: '!room:example.org',
    members: [],
    onOpenThread,
  });
  await vi.waitFor(() => {
    expect(rows()).toHaveLength(1);
  });
  expect(within(rows()[0]).getByText('Ana', { ignore: '[hidden]' })).toBeInTheDocument();
  expect(within(rows()[0]).getByText('First topic')).toBeInTheDocument();
  expect(within(rows()[0]).getByRole('button', { name: 'Open thread' })).toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: 'Load more threads' }));
  await vi.waitFor(() => {
    expect(rows()).toHaveLength(2);
  });
  expect(core.rpc.timeline.loadThreads).toHaveBeenCalledWith({ subscription: 1, more: true });
  expect(screen.queryByRole('button', { name: 'Load more threads' })).not.toBeInTheDocument();

  await user.click(within(rows()[1]).getByText('Second topic'));
  expect(onOpenThread).toHaveBeenCalledWith('$b');
});

test('the unread filter shows only unread threads', async () => {
  const user = userEvent.setup();
  const push = serveThreads([root('$b', 'Boring topic;dr'), root('$a', 'First topic')]);
  renderWithTooltips(ThreadList, {
    roomId: '!room:example.org',
    members: [],
    onOpenThread: vi.fn(),
  });
  await vi.waitFor(() => {
    expect(rows()).toHaveLength(2);
  });

  push({ unread: [{ root_id: '$b', fresh: false, replies: 1 }] });
  await user.click(screen.getByRole('button', { name: /^Unread/ }));
  await vi.waitFor(() => {
    expect(rows()).toHaveLength(1);
  });
  expect(within(rows()[0]).getByText('Boring topic;dr')).toBeInTheDocument();
});

test('a thread shows its unread reply count and a thread never read shows New', async () => {
  const day = 24 * 60 * 60 * 1000;
  const thread = (id: string, body: string, sender: string, replyAge: number) => ({
    ...root(`$${id}`, body),
    thread_summary: {
      num_replies: 2,
      latest_event_id: `$${id}-reply`,
      latest_timestamp: Date.now() - replyAge * day,
      latest_sender: sender,
      current_user_participated: null,
      latest_body: 'A reply',
      latest_fallback: null,
      latest_emotes: [],
    },
  });
  const push = serveThreads([
    thread('release', 'Release follow-up', '@bob:example.org', 0),
    thread('welcome', 'Welcome thread', '@ana:example.org', 1),
  ]);
  renderWithTooltips(ThreadList, {
    roomId: '!room:example.org',
    members: [],
    onOpenThread: vi.fn(),
  });
  await vi.waitFor(() => {
    expect(rows()).toHaveLength(2);
  });
  push({
    unread: [
      { root_id: '$release', fresh: false, replies: 2 },
      { root_id: '$welcome', fresh: true, replies: 0 },
    ],
  });
  await tick();

  const [release, welcome] = rows();
  expect(release).toHaveTextContent('Release follow-up');
  expect(release).toHaveTextContent('2 unread replies');
  expect(welcome).toHaveTextContent('Welcome thread');
  expect(welcome).toHaveTextContent('New');
});
