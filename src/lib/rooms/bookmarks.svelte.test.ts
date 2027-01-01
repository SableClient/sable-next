import { expect, onTestFinished, test, vi } from 'vitest';

import { createCoreStub } from '#lib/core/__mocks__/context.js';
import type { BookmarkView, CoreEvent } from '#src/generated/protocol';

import { Bookmarks } from './bookmarks.svelte.js';

const room = '!a:example.org';

function bookmark(roomId: string, eventId: string): BookmarkView {
  return {
    bookmark_id: `bmk_${eventId}`,
    room_id: roomId,
    event_id: eventId,
    room_name: null,
    sender: null,
    body_preview: null,
    bookmarked_ts: 0,
  };
}

function fixture(...bookmarks: BookmarkView[]) {
  const core = createCoreStub();
  let emit: (event: CoreEvent) => void = () => {};
  core.subscribeEvents.mockImplementation((listener) => {
    emit = listener;
    return () => {};
  });
  const account = core.rpc.account;
  account.subscribeBookmarks.mockResolvedValue({ subscription: 1, bookmarks });
  core.rpc.timeline.unsubscribe.mockResolvedValue(null);
  const store = new Bookmarks(core);
  onTestFinished(() => {
    store.dispose();
  });
  return {
    core,
    account,
    store,
    push: (...next: BookmarkView[]) => {
      emit({ type: 'bookmarks_view_changed', subscription: 1, bookmarks: next });
    },
  };
}

test('one view answers for every room and follows what the core pushes', async () => {
  const { account, store, push } = fixture(bookmark(room, '$one'), bookmark('!b:x', '$two'));
  store.load();
  store.load();
  await vi.waitFor(() => {
    expect(store.has(room, '$one')).toBe(true);
  });
  expect(account.subscribeBookmarks).toHaveBeenCalledOnce();
  expect(store.has('!b:x', '$two')).toBe(true);
  expect(store.has(room, '$two')).toBe(false);
  expect(store.has(room, null)).toBe(false);

  push(bookmark(room, '$three'));
  expect(store.entries.map((entry) => entry.event_id)).toEqual(['$three']);
});

test('toggling asks for the opposite, and a removal shows as soon as it is written', async () => {
  const { account, store } = fixture(bookmark(room, '$one'));
  store.load();
  await vi.waitFor(() => {
    expect(store.entries).toHaveLength(1);
  });
  account.setBookmark.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

  await store.toggle(room, '$two');
  expect(account.setBookmark).toHaveBeenLastCalledWith(
    expect.objectContaining({ room_id: room, event_id: '$two', bookmarked: true })
  );
  await store.toggle(room, '$one');
  expect(account.setBookmark).toHaveBeenLastCalledWith(
    expect.objectContaining({ room_id: room, event_id: '$one', bookmarked: false })
  );
  expect(store.entries).toEqual([]);
});

test('bookmarks that could not be read are asked for again on the next load', async () => {
  const { account, store } = fixture(bookmark(room, '$one'));
  account.subscribeBookmarks.mockRejectedValueOnce(new Error('offline'));
  store.load();
  await vi.waitFor(() => {
    store.load();
    expect(store.has(room, '$one')).toBe(true);
  });
  expect(account.subscribeBookmarks).toHaveBeenCalledTimes(2);
});

test('another account starts from its own bookmarks', async () => {
  const { core, account, store } = fixture(bookmark(room, '$one'));
  store.load();
  await vi.waitFor(() => {
    expect(store.entries).toHaveLength(1);
  });
  account.subscribeBookmarks.mockResolvedValue({ subscription: 2, bookmarks: [] });
  core.accountRevision += 1;
  store.load();

  expect(store.entries).toEqual([]);
  expect(core.rpc.timeline.unsubscribe).toHaveBeenCalledWith({ subscription: 1 });
});
