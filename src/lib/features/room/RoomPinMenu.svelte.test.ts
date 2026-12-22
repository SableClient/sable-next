// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';

import type { CoreEvent, PinnedViewChange, TimelineItemView } from '#src/generated/protocol';

vi.mock('#lib/core/context.js');
vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));
vi.mock('#lib/rooms/room-list.svelte.js', () => ({ useRoomList: () => ({ rooms: [] }) }));
vi.mock('#lib/personas/personas.svelte.js', () => ({
  usePersonaStore: () => ({ personas: [], load: () => Promise.resolve() }),
}));

import { core as baseCore } from '#lib/core/__mocks__/context.js';
import { timelineMediaItems } from '#lib/ui/media/media-items.js';
import RoomPinMenuHarness from './RoomPinMenuHarness.test.svelte';
import { withRowFields } from '#lib/features/room/timeline/row-fixtures.js';
import { mediaViewerState } from '#lib/ui/media/media-viewer-state.svelte.ts';

const core = baseCore;
Object.assign(core.rpc.rooms, {
  cosmetics: vi.fn(() => Promise.resolve({ users: [], space_id: null })),
});

const SUBSCRIPTION = 7;
let listeners: ((event: CoreEvent) => void)[] = [];
function push(...changes: PinnedViewChange[]) {
  for (const listener of listeners) {
    listener({ type: 'pinned_view_diff', subscription: SUBSCRIPTION, changes });
  }
}
function opened(pinned_ids: string[], unread: number) {
  return { subscription: SUBSCRIPTION, pins: { pinned_ids, unread, fresh_ids: [] } };
}

const timeline = Object.assign(baseCore.rpc.timeline, {
  subscribePins: vi.fn(() => Promise.resolve(opened(['$image', '$second'], 2))),
  resolvePins: vi.fn(() => {
    push({ op: 'resolved', items: [image, secondImage], settled: ['$image', '$second'] });
    return Promise.resolve(null);
  }),
  markPinsSeen: vi.fn(({ pinned_ids }: { room_id: string; pinned_ids: string[] }) => {
    push({ op: 'pins', pins: { pinned_ids, unread: 0, fresh_ids: [] } });
    return Promise.resolve({ pinned_ids, unread: 0, fresh_ids: [] });
  }),
  unsubscribe: vi.fn(() => Promise.resolve(null)),
  rpc: { account: {} },
});
core.subscribeEvents.mockImplementation((listener) => {
  listeners.push(listener);
  return () => {
    listeners = listeners.filter((known) => known !== listener);
  };
});

const image = {
  row: 'message',
  forwardable: true,
  redactable: true,
  visibility: 'always',
  id: '$image',
  event_id: '$image',
  transaction_id: null,
  send_state: null,
  sender: '@alice:example.org',
  sender_name: 'Alice',
  sender_avatar: null,
  timestamp: 0,
  content: {
    kind: 'image',
    edited: false,
    html: null,
    filename: 'photo.png',
    caption: null,
    source: 'mxc://example.org/photo',
    external_url: null,
    mime: 'image/png',
    width: 800,
    height: 600,
    size: null,
    blurhash: null,
    thumbnail: null,
    spoiler: null,
    alt: null,
    animated: null,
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
} satisfies TimelineItemView;

const secondImage = withRowFields({
  ...image,
  id: '$second',
  event_id: '$second',
  content: { ...image.content, filename: 'second.png', source: 'mxc://example.org/second' },
});

afterEach(() => {
  listeners = [];
  timeline.subscribePins.mockClear();
  timeline.resolvePins.mockClear();
  timeline.markPinsSeen.mockClear();
  timeline.unsubscribe.mockClear();
  vi.unstubAllGlobals();
  core.fetchMedia.mockClear();
  core.session = null;
  mediaViewerState.close();
});

test.each([
  [false, 'click'],
  [false, 'keyboard'],
  [true, 'click'],
  [true, 'keyboard'],
] as const)('opens a pinned image (narrow=%s, activation=%s)', async (narrow, activation) => {
  core.session = { account_id: `${String(narrow)}-${activation}` };
  if (narrow) {
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
  }
  const user = userEvent.setup({ delay: null });
  const onJump = vi.fn();
  const openPaneleSpy = vi.spyOn(mediaViewerState, 'openPanel');
  render(RoomPinMenuHarness, {
    menu: { roomId: '!room:example.org', members: [], canPin: false, onJump },
  });

  await user.click(screen.getByRole('button', { name: 'Pinned messages' }));
  const button = await screen.findByRole('button', { name: 'Open photo.png' });
  if (activation === 'keyboard') {
    if (!narrow) {
      await vi.waitFor(() => {
        expect(screen.getByRole('button', { name: 'Close pinned messages' })).toHaveFocus();
      });
    }
    button.focus();
    await user.keyboard('{Enter}');
  } else {
    await user.click(button);
  }

  await vi.waitFor(() => {
    expect(openPaneleSpy).toHaveBeenCalledWith(
      timelineMediaItems([secondImage, image]),
      '$image',
      expect.any(Function)
    );
  });
  const viewer = await screen.findByRole('dialog', { name: 'Media viewer' });
  expect(viewer).toHaveTextContent('2 of 2');
  expect(core.fetchMedia).toHaveBeenCalledWith('mxc://example.org/photo', 0, 0);
  expect(onJump).not.toHaveBeenCalled();
  await vi.waitFor(() => {
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Pinned messages' })).not.toBeInTheDocument();
  });
});

test('shows the total pin count on the button, even once the pins are read', async () => {
  timeline.subscribePins.mockResolvedValueOnce(opened(['$image', '$second'], 0));
  render(RoomPinMenuHarness, { menu: menuFor('!count:example.org') });

  const button = screen.getByRole('button', { name: 'Pinned messages' });
  await vi.waitFor(() => {
    expect(button).toHaveTextContent('2');
  });
});

test('reports the unread pin count and clears it once the pins are seen', async () => {
  const user = userEvent.setup({ delay: null });
  render(RoomPinMenuHarness, { menu: menuFor('!unread:example.org') });

  const unread = screen.getByTestId('pins-unread');
  await vi.waitFor(() => {
    expect(unread).toHaveTextContent('2');
  });
  await user.click(screen.getByRole('button', { name: 'Pinned messages' }));
  await vi.waitFor(() => {
    expect(unread).toHaveTextContent('0');
  });
  expect(timeline.markPinsSeen).toHaveBeenCalledExactlyOnceWith({
    room_id: '!unread:example.org',
    pinned_ids: ['$image', '$second'],
  });
});

test('an opened list resolves only what it shows, newest first', async () => {
  const user = userEvent.setup({ delay: null });
  render(RoomPinMenuHarness, { menu: menuFor('!resolve:example.org') });

  expect(timeline.resolvePins).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Pinned messages' }));
  await screen.findByRole('button', { name: 'Open photo.png' });

  expect(timeline.resolvePins).toHaveBeenCalledWith(
    expect.objectContaining({ subscription: SUBSCRIPTION, start: 0 })
  );
});

test('a pin dropped by the core leaves the list', async () => {
  const user = userEvent.setup({ delay: null });
  render(RoomPinMenuHarness, { menu: menuFor('!dropped:example.org') });

  await user.click(screen.getByRole('button', { name: 'Pinned messages' }));
  await screen.findByRole('button', { name: 'Open second.png' });
  push({ op: 'pins', pins: { pinned_ids: ['$second'], unread: 0, fresh_ids: [] } });

  await vi.waitFor(() => {
    expect(screen.queryByRole('button', { name: 'Open photo.png' })).not.toBeInTheDocument();
  });
  expect(screen.getByRole('button', { name: 'Open second.png' })).toBeInTheDocument();
});

test('switching rooms while open drops the previous room pins', async () => {
  const user = userEvent.setup({ delay: null });
  const menu = menuFor('!switch-from:example.org');
  const { rerender } = render(RoomPinMenuHarness, { menu });

  await user.click(screen.getByRole('button', { name: 'Pinned messages' }));
  await screen.findByRole('button', { name: 'Open photo.png' });
  timeline.subscribePins.mockImplementationOnce(() => new Promise(() => {}));
  await rerender({ menu: { ...menu, roomId: '!switch-to:example.org' } });

  await vi.waitFor(() => {
    expect(screen.queryByRole('button', { name: 'Open photo.png' })).not.toBeInTheDocument();
  });
  expect(timeline.unsubscribe).toHaveBeenCalledWith({ subscription: SUBSCRIPTION });
});

function menuFor(roomId: string) {
  return { roomId, members: [], canPin: false, onJump: vi.fn() };
}
