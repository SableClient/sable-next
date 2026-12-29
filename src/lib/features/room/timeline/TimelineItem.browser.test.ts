import { afterEach, expect, test, vi } from 'vitest';
import { commands, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

import type { ProfileView, TimelineItemView } from '#src/generated/protocol';

vi.mock('#lib/core/context.js', async () => {
  const mock = await import('#lib/core/__mocks__/context.js');
  return { useCoreClient: () => mock.core, provideCoreClient: vi.fn() };
});
vi.mock('#lib/rooms/room-list.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#lib/rooms/room-list.svelte.js')>()),
  useRoomList: () => ({ rooms: [] }),
}));
vi.mock('#lib/personas/personas.svelte.js', () => ({
  usePersonaStore: () => ({ personas: [], load: () => Promise.resolve() }),
}));
vi.mock('#lib/rooms/presence.svelte.js', async () => {
  const actual = await vi.importActual<typeof import('#lib/rooms/presence.svelte.js')>(
    '#lib/rooms/presence.svelte.js'
  );
  return { ...actual, usePresenceStore: () => ({ get: () => null, peek: () => null }) };
});

import { core } from '#lib/core/__mocks__/context.js';

import { setPreference } from '#lib/settings/preferences.svelte.js';

import TimelineItemHarness from './TimelineItemHarness.test.svelte';

import { withRowFields } from '#lib/features/room/timeline/row-fixtures.js';
import { preferences } from '#lib/settings/preferences.svelte.js';
import { onTestFinished } from 'vitest';

declare module 'vitest/browser' {
  interface BrowserCommands {
    emulateColorScheme: (scheme: 'light' | 'dark') => Promise<void>;
  }
}

afterEach(async () => {
  document.body.removeAttribute('style');
  await commands.emulateColorScheme('light');
  await page.viewport(414, 800);
  setPreference('replyPreviewStyle', 'connected');
});

const profile: ProfileView = {
  user_id: '@alice:example.test',
  display_name: 'Alice',
  avatar_url: null,
  real_name: 'Alice',
  real_avatar_url: null,
  bio: null,
  hero_color: null,
  hero_brightness: null,
  banner_url: null,
  status: null,
  pronouns: [],
  timezone: null,
  name_color_light: '#b0306a',
  name_color_dark: '#f09ac0',
  animal: null,
  extra: [],
  supporter_awards: null,
  legacy_fields: [],
};

function message(id: string, sender: string, senderName: string): TimelineItemView {
  return withRowFields({
    id,
    event_id: `$${id}:example.test`,
    transaction_id: null,
    send_state: null,
    sender,
    sender_name: senderName,
    sender_avatar: null,
    timestamp: 0,
    content: {
      kind: 'message',
      body: `Message from ${senderName}`,
      html: `Message from ${senderName}`,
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

function mountItem(
  item: TimelineItemView,
  layout: 'modern' | 'compact' | 'bubble' = 'modern',
  extra: Record<string, unknown> = {}
) {
  core.profile.mockImplementation((userId: string) =>
    userId === profile.user_id ? profile : { ...profile, user_id: userId }
  );
  return render(TimelineItemHarness, {
    core,
    item: { item, collapsed: false, layout, ...extra },
  });
}

function swipeRow(row: HTMLElement, fromX: number, toX: number): void {
  const touch = (type: string, x: number) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'touches', {
      value: type === 'touchend' ? [] : [{ clientX: x, clientY: 20 }],
    });
    row.dispatchEvent(event);
  };
  touch('touchstart', fromX);
  for (let step = 1; step <= 10; step += 1) touch('touchmove', fromX + ((toX - fromX) * step) / 10);
  touch('touchend', toX);
}

function doubleTapRow(row: HTMLElement): void {
  for (let tap = 0; tap < 2; tap += 1) {
    for (const type of ['pointerdown', 'pointerup']) {
      row.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          pointerType: 'touch',
          isPrimary: true,
          clientX: 100,
          clientY: 100,
        })
      );
    }
  }
}

async function mountGestureRow() {
  await page.viewport(412, 915);
  const handlers = { onReply: vi.fn(), onToggleReaction: vi.fn(), onOpenThread: vi.fn() };
  await mountItem(message('gesture', '@alice:example.test', 'Alice'), 'modern', handlers);
  const row = document.querySelector<HTMLElement>('article.message');
  if (!row) throw new Error('the message row is not rendered');
  return { row, ...handlers };
}

const GESTURE_PREFERENCES = [
  'messageSwipeAction',
  'messageSwipeEndAction',
  'messageLongSwipeEndAction',
  'doubleTapAction',
  'doubleTapReaction',
] as const;

function restoreGesturePreferences(): void {
  const before = Object.fromEntries(GESTURE_PREFERENCES.map((key) => [key, preferences[key]]));
  onTestFinished(() => {
    for (const key of GESTURE_PREFERENCES) setPreference(key, before[key] as never);
  });
}

test('a hover action still fires when the row loses hover and focus mid-press', async () => {
  await page.viewport(1280, 700);
  document.body.style.paddingTop = '120px';
  const onReply = vi.fn();
  await mountItem(message('menu-2', '@alice:example.test', 'Alice'), 'modern', {
    onReply,
  });
  const row = document.querySelector<HTMLElement>('article.message');
  if (!row) throw new Error('the message row is not rendered');
  await userEvent.hover(row);
  const button = row.querySelector<HTMLElement>('.message-actions .message-action-button');
  if (!button) throw new Error('the reply action is not rendered');
  await userEvent.hover(button);
  button.dispatchEvent(
    new PointerEvent('pointerdown', {
      bubbles: true,
      pointerType: 'mouse',
      isPrimary: true,
      buttons: 1,
    })
  );
  button.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
  row.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse', buttons: 1 }));
  button.dispatchEvent(
    new PointerEvent('pointerup', { bubbles: true, pointerType: 'mouse', isPrimary: true })
  );
  button.click();

  await expect.poll(() => onReply.mock.calls.length).toBe(1);
});

test('right-clicking a message closes the toolbar menu it left open', async () => {
  await page.viewport(900, 600);
  const screen = await mountItem(message('menu-3', '@alice:example.test', 'Alice'));
  const row = document.querySelector<HTMLElement>('article.message');
  if (!row) throw new Error('the message row is not rendered');
  const box = row.getBoundingClientRect();
  const menu = () => document.querySelectorAll('.message-menu');

  await userEvent.hover(row);
  const more = screen.getByRole('button', { name: 'More actions' });
  await userEvent.click(more);
  await expect.poll(() => menu().length).toBe(1);

  await userEvent.click(screen.getByRole('article').first(), {
    button: 'right',
    position: { x: 20, y: box.height / 2 },
  });
  await expect
    .poll(() => document.querySelector('[aria-label="More actions"][aria-expanded="true"]'))
    .toBeNull();
  expect(menu()).toHaveLength(1);
});

test('right-clicking a message closes the reaction picker it left open', async () => {
  await page.viewport(900, 900);
  document.body.style.paddingTop = '560px';
  const screen = await mountItem(message('menu-4', '@alice:example.test', 'Alice'), 'modern', {
    onToggleReaction: vi.fn(),
  });
  const row = document.querySelector<HTMLElement>('article.message');
  if (!row) throw new Error('the message row is not rendered');
  const box = row.getBoundingClientRect();

  await userEvent.hover(row);
  await userEvent.click(screen.getByRole('button', { name: 'Add reaction' }));
  await expect.poll(() => document.querySelector('.reaction-picker')).not.toBeNull();

  await userEvent.click(screen.getByRole('article').first(), {
    button: 'right',
    position: { x: 20, y: box.height / 2 },
  });
  await expect.poll(() => document.querySelector('.message-menu')).not.toBeNull();
  await expect.poll(() => document.querySelector('.reaction-picker')).toBeNull();
});

test('by default a left swipe replies, a double tap reacts and a right swipe does nothing', async () => {
  restoreGesturePreferences();
  const { row, onReply, onToggleReaction, onOpenThread } = await mountGestureRow();

  swipeRow(row, 340, 220);
  expect(onReply).toHaveBeenCalledTimes(1);

  doubleTapRow(row);
  expect(onToggleReaction).toHaveBeenCalledTimes(1);
  expect(onToggleReaction.mock.calls[0]).toContain('❤️');

  swipeRow(row, 200, 340);
  expect(onReply).toHaveBeenCalledTimes(1);
  expect(onToggleReaction).toHaveBeenCalledTimes(1);
  expect(onOpenThread).not.toHaveBeenCalled();
});

test('each gesture runs the action set for it', async () => {
  restoreGesturePreferences();
  setPreference('messageSwipeAction', 'react');
  setPreference('messageSwipeEndAction', 'reply');
  setPreference('messageLongSwipeEndAction', 'thread');
  setPreference('doubleTapAction', 'none');
  setPreference('doubleTapReaction', '🔥');
  const { row, onReply, onToggleReaction, onOpenThread } = await mountGestureRow();

  swipeRow(row, 340, 220);
  expect(onToggleReaction).toHaveBeenCalledTimes(1);
  expect(onToggleReaction.mock.calls[0]).toContain('🔥');

  doubleTapRow(row);
  expect(onToggleReaction).toHaveBeenCalledTimes(1);

  swipeRow(row, 100, 220);
  expect(onReply).toHaveBeenCalledTimes(1);

  swipeRow(row, 60, 400);
  expect(onOpenThread).toHaveBeenCalledTimes(1);
});
