// @vitest-environment happy-dom

import { screen, within } from '@testing-library/svelte';
import { renderWithTooltips } from '#lib/test-support/render-with-tooltips.js';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';

import type { TimelineItemView } from '#src/generated/protocol';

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

const listThreads = vi.fn();
Object.assign(core.rpc.timeline, { listThreads });

afterEach(() => {
  clearThreadRepliesCache();
  core.profile.mockReturnValue(null);
  listThreads.mockReset();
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

test('shows reactions on both the root and the latest reply preview', async () => {
  vi.stubGlobal('IntersectionObserver', undefined);
  const topic = root('$topic', 'A thread');
  topic.thread_summary = {
    num_replies: 1,
    latest_event_id: '$reply',
    latest_timestamp: null,
    latest_sender: null,
    current_user_participated: null,
    latest_body: 'Still working on it',
    latest_fallback: null,
    latest_emotes: [],
  };
  listThreads.mockResolvedValueOnce({ roots: [topic], next_batch: null });
  core.rpc.messages.eventReactions.mockImplementation(({ event_id }) =>
    Promise.resolve([{ key: event_id === '$topic' ? '🚨' : '✅', senders: ['@ana:example.org'] }])
  );
  renderWithTooltips(ThreadList, {
    roomId: '!room:example.org',
    members: [],
    onOpenThread: vi.fn(),
  });

  expect(await screen.findByText('🚨')).toBeVisible();
  expect(screen.getByText('✅')).toBeVisible();
  expect(screen.getByText('Still working on it')).toBeVisible();
});

const rows = () => within(screen.getByRole('list')).getAllByRole('listitem');

test('lists thread roots page by page and opens the one picked', async () => {
  const user = userEvent.setup();
  listThreads
    .mockResolvedValueOnce({ roots: [root('$a', 'First topic')], next_batch: 'next' })
    .mockResolvedValueOnce({ roots: [root('$b', 'Second topic')], next_batch: null });
  const onOpenThread = vi.fn();
  renderWithTooltips(ThreadList, {
    roomId: '!room:example.org',
    members: [],
    onOpenThread,
  });
  await vi.waitFor(() => {
    expect(rows()).toHaveLength(1);
  });
  expect(within(rows()[0]).getByText('Ana')).toBeInTheDocument();
  expect(within(rows()[0]).getByText('First topic')).toBeInTheDocument();
  expect(within(rows()[0]).getByRole('button', { name: 'Open thread' })).toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: 'Load more threads' }));
  await vi.waitFor(() => {
    expect(rows()).toHaveLength(2);
  });
  expect(listThreads).toHaveBeenLastCalledWith({ room_id: '!room:example.org', from: 'next' });
  expect(screen.queryByRole('button', { name: 'Load more threads' })).not.toBeInTheDocument();

  await user.click(within(rows()[1]).getByText('Second topic'));
  expect(onOpenThread).toHaveBeenCalledWith('$b');
});

test('says so when a room has no threads', async () => {
  listThreads.mockResolvedValueOnce({ roots: [], next_batch: null });
  renderWithTooltips(ThreadList, {
    roomId: '!room:example.org',
    members: [],
    onOpenThread: vi.fn(),
  });

  expect(await screen.findByText('No threads in this room yet.')).toBeInTheDocument();
});

test('a root shows its reply count and latest reply instead of an open button', async () => {
  const user = userEvent.setup();
  listThreads.mockResolvedValueOnce({
    roots: [
      {
        ...root('$a', 'First topic'),
        thread_summary: {
          num_replies: 3,
          latest_event_id: '$z',
          latest_timestamp: null,
          latest_sender: null,
          current_user_participated: null,
          latest_body: 'Last word',
          latest_fallback: null,
          latest_emotes: [],
        },
      },
    ],
    next_batch: null,
  });
  const onOpenThread = vi.fn();
  renderWithTooltips(ThreadList, {
    roomId: '!room:example.org',
    members: [],
    onOpenThread,
  });

  const summary = await screen.findByRole('button', { name: /3 replies/ });
  expect(summary).toHaveTextContent('Last word');
  expect(screen.queryByRole('button', { name: 'Open thread' })).not.toBeInTheDocument();

  await user.click(summary);
  expect(onOpenThread).toHaveBeenCalledWith('$a');
});

test('thread previews show the sender profile color and pronouns', async () => {
  core.profile.mockReturnValue({
    name_color_light: '#2f5a1f',
    name_color_dark: '#9fd07c',
    pronouns: [{ summary: 'they/them', language: null }],
  });
  listThreads.mockResolvedValueOnce({ roots: [root('$a', 'First topic')], next_batch: null });
  renderWithTooltips(ThreadList, {
    roomId: '!room:example.org',
    members: [],
    onOpenThread: vi.fn(),
  });

  await vi.waitFor(() => {
    expect(core.profile).toHaveBeenCalledWith('@ana:example.org');
    expect(screen.getByText('they/them')).toBeInTheDocument();
  });
  expect(document.querySelector('.message')?.getAttribute('style')).toContain(
    '--name-color-on-light: #2f5a1f'
  );
});

test('the unread filter shows only unread threads', async () => {
  const user = userEvent.setup();
  listThreads.mockResolvedValueOnce({
    roots: [root('$a', 'First topic'), { ...root('$b', 'Boring topic;dr'), timestamp: Date.now() }],
    next_batch: null,
  });
  core.rpc.timeline.unreadDiagnostics.mockResolvedValueOnce({
    main: { unread: 0, notifying: 0, highlight: 0, receipt_event_id: null },
    server_notifications: 0,
    server_highlights: 0,
    unthreaded_receipt_timestamp: null,
    threads: [
      { root_event_id: '$b', unread: 1, notifying: 0, highlight: 0, receipt_event_id: '$seen' },
    ],
  });
  renderWithTooltips(ThreadList, {
    roomId: '!room:example.org',
    members: [],
    onOpenThread: vi.fn(),
  });
  await vi.waitFor(() => {
    expect(rows()).toHaveLength(2);
  });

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
  listThreads.mockResolvedValueOnce({
    roots: [
      thread('release', 'Release follow-up', '@bob:example.org', 0),
      thread('welcome', 'Welcome thread', '@ana:example.org', 1),
    ],
    next_batch: null,
  });
  core.rpc.timeline.unreadDiagnostics.mockResolvedValueOnce({
    main: { unread: 0, notifying: 0, highlight: 0, receipt_event_id: null },
    server_notifications: 0,
    server_highlights: 0,
    unthreaded_receipt_timestamp: null,
    threads: [
      {
        root_event_id: '$release',
        unread: 2,
        notifying: 0,
        highlight: 0,
        receipt_event_id: '$previous',
      },
    ],
  });
  renderWithTooltips(ThreadList, {
    roomId: '!room:example.org',
    members: [],
    onOpenThread: vi.fn(),
  });
  await vi.waitFor(() => {
    expect(rows()).toHaveLength(2);
  });

  const [release, welcome] = rows();
  expect(release).toHaveTextContent('Release follow-up');
  expect(release.querySelector('.thread-unread-count')).toBeInTheDocument();
  expect(release).toHaveTextContent('2 unread replies');
  expect(welcome).toHaveTextContent('Welcome thread');
  expect(welcome.querySelector('.thread-unread-dot')).toBeInTheDocument();
  expect(welcome).toHaveTextContent('New');
});

test('says so when there are no unread threads', async () => {
  const user = userEvent.setup();
  listThreads.mockResolvedValueOnce({ roots: [root('$a', 'First topic')], next_batch: null });
  renderWithTooltips(ThreadList, {
    roomId: '!room:example.org',
    members: [],
    onOpenThread: vi.fn(),
  });

  await user.click(await screen.findByRole('button', { name: 'Unread' }));
  expect(screen.getByText('No unread threads.')).toBeInTheDocument();
});
