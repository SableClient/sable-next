import { expect, test, vi } from 'vitest';

import type { CoreEvent, InboxItemView, InboxStatusView, Rpc } from '#src/generated/protocol';

import { InboxFeed, type InboxFeedCore } from './inbox-feed.svelte';

function item(eventId: string): InboxItemView {
  return {
    room_id: '!room:example.org',
    event_id: eventId,
    ts: 1,
    sender: '@alice:example.org',
    sender_name: 'Alice',
    body: 'hello',
    emotes: [],
    highlight: false,
    is_direct: false,
    encrypted: false,
    read: false,
    thread_root: null,
    reply: false,
  };
}

const CHECKED: InboxStatusView = { has_more: false, checking: false, checked: true, failed: false };

function opened(subscription: number, items: InboxItemView[], status = CHECKED) {
  return { subscription, items, status };
}

function setup(roomId: string | null = null) {
  let emit: (event: CoreEvent) => void = () => {};
  const subscribeInbox = vi.fn<Rpc['notifications']['subscribeInbox']>();
  const backfillInbox = vi.fn<Rpc['notifications']['backfillInbox']>();
  const unsubscribe = vi.fn(() => Promise.resolve(null));
  const core = {
    rpc: { notifications: { subscribeInbox, backfillInbox }, timeline: { unsubscribe } },
    subscribeEvents: (listener: (event: CoreEvent) => void) => {
      emit = listener;
      return () => {};
    },
  } as unknown as InboxFeedCore;
  return {
    feed: new InboxFeed(core, roomId),
    subscribeInbox,
    backfillInbox,
    unsubscribe,
    emit: (event: CoreEvent) => {
      emit(event);
    },
  };
}

const ids = (feed: InboxFeed) => feed.items.map((entry) => entry.event_id);

test('a slower earlier query never overwrites a newer one', async () => {
  const { feed, subscribeInbox, unsubscribe } = setup();
  const first = Promise.withResolvers<ReturnType<typeof opened>>();
  subscribeInbox
    .mockReturnValueOnce(first.promise)
    .mockResolvedValueOnce(opened(2, [item('$new')]));

  feed.open('all', false, 30);
  feed.open('mentions', false, 30);
  await feed.opening;
  first.resolve(opened(1, [item('$stale')]));

  await vi.waitFor(() => {
    expect(unsubscribe).toHaveBeenCalledExactlyOnceWith({ subscription: 1 });
  });
  expect(ids(feed)).toEqual(['$new']);
});

test('pushed changes update the entries and the status', async () => {
  const { feed, subscribeInbox, emit } = setup();
  subscribeInbox.mockResolvedValue(
    opened(1, [item('$a')], { ...CHECKED, checking: true, checked: false })
  );
  feed.open('all', false, 30);
  await feed.opening;
  expect(feed.checking).toBe(true);

  emit({
    type: 'inbox_view_diff',
    subscription: 1,
    diffs: [{ op: 'insert', index: 0, value: item('$b') }],
    status: { ...CHECKED, failed: true },
  });

  expect(ids(feed)).toEqual(['$b', '$a']);
  expect(feed.checking).toBe(false);
  expect(feed.checked).toBe(true);
  expect(feed.failed).toBe(true);
});

test('a query that cannot open is reported until one does', async () => {
  const { feed, subscribeInbox } = setup();
  subscribeInbox.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(opened(1, []));

  feed.open('all', false, 30);
  await feed.opening;
  expect(feed.failed).toBe(true);
  expect(feed.loaded).toBe(true);

  feed.open('all', false, 30);
  await feed.opening;
  expect(feed.failed).toBe(false);
});

test('older history is read one batch at a time and its failure clears on the next', async () => {
  const { feed, backfillInbox } = setup('!room');
  backfillInbox
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ recorded: 1, has_more: false });

  await Promise.all([feed.loadHistory(), feed.loadHistory()]);
  expect(backfillInbox).toHaveBeenCalledExactlyOnceWith({ include_read: true, room_id: '!room' });
  expect(feed.failed).toBe(true);
  expect(feed.loadingHistory).toBe(false);

  await feed.loadHistory();
  expect(feed.failed).toBe(false);
  expect(feed.olderHistory).toBe(false);
});
