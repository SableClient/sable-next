// @vitest-environment happy-dom
import { flushSync } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { CoreClient } from '#lib/core/client.svelte.js';
import type { ThreadRoots } from '#lib/rooms/thread-roots.svelte.js';

import { RoomLanding } from './room-landing.svelte.js';
import { dropSearchParams } from './room-navigation.js';
import { RoomPanels } from './room-panels.svelte.js';

const { location } = vi.hoisted(() => ({ location: { url: new URL('https://sable.test/') } }));

vi.mock('$app/state', () => ({ page: location }));
vi.mock('./room-navigation.js', () => ({ dropSearchParams: vi.fn(() => Promise.resolve()) }));
vi.mock('#lib/platform/overlay-back.svelte.js', () => ({
  afterOverlayPops: () => Promise.resolve(),
}));

const eventSource = vi.fn();
const markRootRead = vi.fn();
let route = $state<{ eventId: string | null; notifiedEventId: string | null }>({
  eventId: null,
  notifiedEventId: null,
});
let panels: RoomPanels;
let landing: RoomLanding;
let stop: () => void;

function relatesTo(rel_type: string, event_id: string): { source: string } {
  return { source: JSON.stringify({ content: { 'm.relates_to': { rel_type, event_id } } }) };
}

function open(next: { thread?: string; eventId?: string; notifiedEventId?: string }): void {
  location.url = new URL(`https://sable.test/${next.thread ? `?thread=${next.thread}` : ''}`);
  route = { eventId: next.eventId ?? null, notifiedEventId: next.notifiedEventId ?? null };
  stop = $effect.root(() => {
    panels = new RoomPanels();
    landing = new RoomLanding(
      { rpc: { timeline: { eventSource } } } as unknown as CoreClient,
      panels,
      { markRootRead } as unknown as ThreadRoots,
      {
        roomId: () => '!room:example.org',
        eventId: () => route.eventId,
        notifiedEventId: () => route.notifiedEventId,
        desktop: () => true,
        drawerCovered: () => false,
      }
    );
    landing.track();
  });
  flushSync();
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  stop();
});

test('a thread link opens its thread, and closing it drops the link', async () => {
  open({ thread: '$root' });
  expect(panels.threadRootId).toBe('$root');
  expect(markRootRead).toHaveBeenCalledExactlyOnceWith('$root');

  landing.closeThread();
  flushSync();
  expect(panels.threadRootId).toBeNull();
  await vi.waitFor(() => {
    expect(dropSearchParams).toHaveBeenCalledExactlyOnceWith(['thread']);
  });
});

test('a link to a thread reply opens the thread and focuses its root in the timeline', async () => {
  eventSource.mockResolvedValue(relatesTo('m.thread', '$root'));
  open({ eventId: '$reply' });
  expect(landing.resolving).toBe(true);

  await vi.waitFor(() => {
    expect(landing.resolving).toBe(false);
  });
  expect(panels.threadRootId).toBe('$root');
  expect(landing.threadEventId).toBe('$reply');
  expect(landing.timelineEventId).toBe('$root');
});

test('a linked event that cannot be read is still opened in the timeline', async () => {
  eventSource.mockRejectedValue(new Error('not found'));
  open({ eventId: '$gone' });

  await vi.waitFor(() => {
    expect(landing.resolving).toBe(false);
  });
  expect(panels.threadRootId).toBeNull();
  expect(landing.timelineEventId).toBe('$gone');
});

test('a notification for an edit lands on the message it edits', async () => {
  eventSource.mockResolvedValue(relatesTo('m.replace', '$original'));
  open({ notifiedEventId: '$edit' });
  expect(landing.landingEventId).toBe('$edit');

  await vi.waitFor(() => {
    expect(landing.landingEventId).toBe('$original');
  });
  expect(panels.threadRootId).toBeNull();
});

test('a lookup that ends after moving to another event is ignored', async () => {
  let answer = (_value: { source: string }): void => {};
  eventSource.mockReturnValueOnce(new Promise((done) => (answer = done)));
  eventSource.mockResolvedValueOnce({ source: '{}' });
  open({ eventId: '$first' });

  route.eventId = '$second';
  flushSync();
  answer(relatesTo('m.thread', '$root'));
  await vi.waitFor(() => {
    expect(landing.resolving).toBe(false);
  });
  expect(panels.threadRootId).toBeNull();
  expect(landing.timelineEventId).toBe('$second');
});
