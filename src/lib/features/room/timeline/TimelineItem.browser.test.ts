import type { CDPSession } from '@vitest/browser-playwright';
import { afterEach, expect, onTestFinished, test, vi } from 'vitest';
import { cdp, commands, page, userEvent } from 'vitest/browser';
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
import { expectNoA11yViolations, ICONS_HIDDEN_BY_LAYOUT } from '#lib/test-support/a11y.js';
import { setCurrentLanguage } from '#lib/language.svelte.js';
import { preferences, setPreference } from '#lib/settings/preferences.svelte.js';

import TimelineItemHarness from './TimelineItemHarness.test.svelte';
import { TimelineEventIndex } from './timeline-event-index';
import { withRowFields } from '#lib/features/room/timeline/row-fixtures.js';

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

function replyToAlice(id: string, sender: string, senderName: string): TimelineItemView {
  return {
    ...message(id, sender, senderName),
    in_reply_to: {
      event_id: '$general-1:example.test',
      sender: '@alice:example.test',
      sender_mentioned: false,
      sender_name: 'Alice',
      body: 'General message 1',
      fallback: null,
      emotes: [],
    },
  };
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

for (const scheme of ['light', 'dark'] as const) {
  test(`a reply names its sender in the colour of their messages on the ${scheme} theme`, async () => {
    await commands.emulateColorScheme(scheme);
    await mountItem(message('alice-says', '@alice:example.test', 'Alice'));
    await mountItem(replyToAlice('reply-to-alice', '@e2e:example.test', 'E2E User'));

    await expect
      .poll(() =>
        document.querySelector('.reply-preview .reply-name, .reply-connected .reply-name')
      )
      .toHaveClass('tinted');
    const reply = document.querySelector('.reply-name');
    const header = document.querySelector('.sender-identity-name.tinted');
    if (!reply || !header) throw new Error('the reply or the header is not rendered');
    expect(getComputedStyle(reply).color).toBe(getComputedStyle(header).color);
  });
}

for (const scheme of ['light', 'dark'] as const) {
  test(`a pinned message names its sender in the colour of their messages on the ${scheme} theme`, async () => {
    await commands.emulateColorScheme(scheme);
    const pinned = message('alice-pinned', '@alice:example.test', 'Alice');
    await mountItem(pinned);
    await mountItem(
      withRowFields({
        ...message('pin-event', '@e2e:example.test', 'E2E User'),
        content: {
          kind: 'state_event',
          event_type: 'm.room.pinned_events',
          state_key: '',
          content: null,
          prev_content: null,
          change: { kind: 'pinned_events', added: [pinned.event_id ?? ''], removed: [], total: 1 },
        },
      }),
      'modern',
      { events: new TimelineEventIndex([pinned], []) }
    );

    await expect
      .poll(() => document.querySelector('.target-preview .target-name'))
      .toHaveClass('tinted');
    const target = document.querySelector('.target-preview .target-name');
    const header = document.querySelector('.sender-identity-name.tinted:not(.target-name)');
    if (!target || !header) throw new Error('the pinned target or the header is not rendered');
    expect(getComputedStyle(target).color).toBe(getComputedStyle(header).color);
  });
}

test('a message that fills its line without wrapping keeps a one-line row on mobile', async () => {
  await page.viewport(390, 844);
  document.body.style.width = '390px';
  const measure = async (text: string) => {
    const item = message('fill-line', '@alice:example.test', 'Alice');
    if (item.content.kind !== 'message') throw new Error('expected a message');
    item.content.body = text;
    item.content.html = text;
    const screen = await mountItem(item);
    await document.fonts.ready;
    const row = document.querySelector('.message');
    const body = row?.querySelector('.formatted-body');
    if (!row || !body) throw new Error('the message row is not rendered');
    const range = document.createRange();
    range.selectNodeContents(body);
    const lines = new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
    const height = Math.round(row.getBoundingClientRect().height);
    await screen.unmount();
    return { lines, height };
  };

  const oneLine = (await measure('word')).height;
  for (let length = 20; length <= 70; length += 1) {
    const { lines, height } = await measure('word '.repeat(20).slice(0, length).trim());
    if (lines === 1) expect(height, `a ${String(length)}-character message`).toBe(oneLine);
  }
});

test('a compact connected reply keeps its connector clear of the name gutter', async () => {
  setPreference('replyPreviewStyle', 'connected');
  await mountItem(replyToAlice('compact-reply', '@bob:example.test', 'Bob'), 'compact');

  const row = document.querySelector('.message');
  const gutter = row?.querySelector('.compact-gutter');
  const reply = row?.querySelector('.reply-connected');
  if (!gutter || !reply) throw new Error('missing compact reply parts');
  const connectorLeft =
    reply.getBoundingClientRect().left + parseFloat(getComputedStyle(reply, '::before').left);
  expect(connectorLeft).toBeGreaterThanOrEqual(gutter.getBoundingClientRect().right);
});

for (const dir of ['ltr', 'rtl'] as const) {
  test(`a connected reply centres its connector on the avatar in ${dir}`, async () => {
    document.documentElement.dir = dir;
    onTestFinished(() => {
      document.documentElement.removeAttribute('dir');
    });
    setPreference('replyPreviewStyle', 'connected');
    await mountItem(replyToAlice('centred-reply', '@bob:example.test', 'Bob'));

    const reply = document.querySelector('.reply-connected');
    const avatar = document.querySelector(
      '.message > .sender-avatar-button, .message > .message-avatar'
    );
    if (!reply || !avatar) throw new Error('missing connected reply parts');
    const box = reply.getBoundingClientRect();
    const line = getComputedStyle(reply, '::before');
    const stroke =
      dir === 'rtl'
        ? box.right - parseFloat(line.right) - parseFloat(line.borderRightWidth) / 2
        : box.left + parseFloat(line.left) + parseFloat(line.borderLeftWidth) / 2;
    const face = avatar.getBoundingClientRect();
    expect(Math.abs(stroke - (face.left + face.right) / 2)).toBeLessThanOrEqual(0.5);
    expect(dir === 'rtl' ? line.borderTopRightRadius : line.borderTopLeftRadius).not.toBe('0px');
  });
}

test('a compact reply preview keeps the name gutter level with the message body', async () => {
  setPreference('replyPreviewStyle', 'compact');
  await mountItem(replyToAlice('compact-reply-name', '@bob:example.test', 'Bob'), 'compact');

  const row = document.querySelector('.message');
  const gutter = row?.querySelector('.compact-gutter');
  const body = row?.querySelector('.formatted-body');
  if (!gutter || !body) throw new Error('missing compact reply parts');
  expect(gutter.getBoundingClientRect().top).toBe(body.getBoundingClientRect().top);
});

test.each([
  ['preserves short multiline quotes', 'First line\nSecond line', 2],
  ['clamps explicit lines', 'One\nTwo\nThree\nFour\nFive\nSix', 5],
  ['clamps wrapped lines', 'A long reply with no explicit line breaks. '.repeat(20), 5],
] as const)('an expanded reply %s', async (_description, text, lines) => {
  setPreference('replyPreviewStyle', 'expanded');
  const item = replyToAlice('expanded-reply', '@bob:example.test', 'Bob');
  if (!item.in_reply_to) throw new Error('Missing reply target');
  item.in_reply_to.body = text;
  await mountItem(item);
  await document.fonts.ready;

  const body = document.querySelector('.reply-expanded .reply-body');
  if (!body) throw new Error('Missing reply text');
  const lineHeight = Number.parseFloat(getComputedStyle(body).lineHeight);
  expect(Math.abs(body.getBoundingClientRect().height - lineHeight * lines)).toBeLessThan(1);
});

test('a mobile connected reply aligns its preview text with the sender name', async () => {
  await page.viewport(390, 844);
  setPreference('replyPreviewStyle', 'connected');
  await mountItem(replyToAlice('aligned-reply', '@bob:example.test', 'Bob'));
  await document.fonts.ready;

  const reply = document.querySelector('.reply-connected');
  const name = reply?.querySelector('.reply-name');
  const body = reply?.querySelector('.reply-body');
  if (!name || !body) throw new Error('Missing reply text');
  const range = document.createRange();
  range.selectNodeContents(name);
  const nameTop = range.getBoundingClientRect().top;
  range.selectNodeContents(body);
  expect(Math.abs(nameTop - range.getBoundingClientRect().top)).toBeLessThanOrEqual(1);
});

test('a connected reply dims its text without filtering inline images', async () => {
  setPreference('replyPreviewStyle', 'connected');
  await mountItem(replyToAlice('undimmed-reply', '@bob:example.test', 'Bob'));

  const body = document.querySelector('.reply-connected .reply-body');
  if (!body) throw new Error('Missing reply text');
  expect(getComputedStyle(body).filter).toBe('none');
});

async function parkPointer(): Promise<void> {
  const spot = document.createElement('div');
  Object.assign(spot.style, {
    position: 'fixed',
    right: '0',
    bottom: '0',
    width: '8px',
    height: '8px',
  });
  document.body.append(spot);
  await userEvent.hover(spot);
  spot.remove();
}

async function widePng(): Promise<Uint8Array<ArrayBuffer>> {
  const canvas = new OffscreenCanvas(600, 40);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No canvas context');
  context.fillStyle = '#3366cc';
  context.fillRect(0, 0, 600, 40);
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  return new Uint8Array(await blob.arrayBuffer());
}

function layers(root: Element): number[][] {
  const frame = root.getBoundingClientRect();
  return [...root.querySelectorAll('.media-image')].map((layer) => {
    const box = layer.getBoundingClientRect();
    return [
      box.left - frame.left,
      box.top - frame.top,
      box.width - frame.width,
      box.height - frame.height,
    ].map(Math.round);
  });
}

test('an avatar picture fills its frame exactly, however wide the image', async () => {
  await parkPointer();
  Object.assign(core, { fetchMedia: vi.fn().mockResolvedValue(await widePng()) });
  await mountItem({
    ...message('wide', '@alice:example.test', 'Alice'),
    sender_avatar: 'mxc://example.test/wide-avatar',
  });

  await expect.poll(() => document.querySelector('.avatar-root img')).not.toBeNull();
  const frame = document.querySelector('.avatar-root:has(img)');
  if (!frame) throw new Error('the avatar frame is not rendered');
  expect(layers(frame)).toEqual([[0, 0, 0, 0]]);
});

test('the hover animation stacks over the still picture inside the frame', async () => {
  await parkPointer();
  Object.assign(core, { fetchMedia: vi.fn().mockResolvedValue(await widePng()) });
  await mountItem({
    ...message('hover', '@hover:example.test', 'Hover'),
    sender_avatar: 'mxc://example.test/hover-avatar',
  });

  await expect.poll(() => document.querySelector('.avatar-root img')).not.toBeNull();
  const frame = document.querySelector<HTMLElement>('.avatar-root:has(img)');
  const row = document.querySelector<HTMLElement>('.message');
  if (!frame || !row) throw new Error('the row is not rendered');
  const width = frame.getBoundingClientRect().width;

  await userEvent.hover(row);
  await expect.poll(() => frame.querySelectorAll('.media-image').length).toBe(2);

  expect(frame.getBoundingClientRect().width).toBe(width);
  expect(layers(frame)).toEqual([
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ]);
});

test.each([
  ['ltr', -1],
  ['rtl', 1],
] as const)(
  'a %s swipe slides the row toward the inline start over its action',
  async (dir, sign) => {
    document.documentElement.dir = dir;
    setCurrentLanguage(dir === 'rtl' ? 'ar' : 'en', dir);
    onTestFinished(() => {
      document.documentElement.dir = 'ltr';
      setCurrentLanguage('en', 'ltr');
    });
    await mountItem(message('swipe', '@alice:example.test', 'Alice'), 'modern', {
      onReply: vi.fn(),
    });
    const row = document.querySelector<HTMLElement>('article.message');
    if (!row) throw new Error('the message row is not rendered');
    const before = row.getBoundingClientRect();
    const touch = (type: string, x: number) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'touches', { value: [{ clientX: x, clientY: 0 }] });
      row.dispatchEvent(event);
    };
    touch('touchstart', 200);
    touch('touchmove', 200 + sign * 40);

    await expect
      .poll(() => sign * (row.getBoundingClientRect().left - before.left))
      .toBeGreaterThan(0);
    const action = row.querySelector('.swipe-action')?.getBoundingClientRect();
    if (!action) throw new Error('the swipe action is not rendered');
    expect(action.left).toBeGreaterThanOrEqual(before.left - 1);
    expect(action.right).toBeLessThanOrEqual(before.right + 1);
  }
);

test('right-clicking the same message again reopens the menu at the pointer', async () => {
  await page.viewport(900, 600);
  const screen = await mountItem(message('menu-2', '@alice:example.test', 'Alice'));
  const row = document.querySelector<HTMLElement>('article.message');
  if (!row) throw new Error('the message row is not rendered');
  const box = row.getBoundingClientRect();
  const menu = () => document.querySelectorAll('.message-menu');
  row.focus();
  await expectNoA11yViolations(document.body, { disableRules: ICONS_HIDDEN_BY_LAYOUT });
  const menuLeft = () => document.querySelector('.message-menu')?.getBoundingClientRect().x ?? 0;

  await userEvent.click(screen.getByRole('article').first(), {
    button: 'right',
    position: { x: 20, y: box.height / 2 },
  });
  await expect.poll(() => menu().length).toBe(1);
  await expectNoA11yViolations(document.body, { disableRules: ICONS_HIDDEN_BY_LAYOUT });
  const first = menuLeft();

  await userEvent.click(screen.getByRole('article').first(), {
    button: 'right',
    position: { x: box.width - 20, y: box.height / 2 },
  });
  await expect.poll(menuLeft).toBeGreaterThan(first + 100);
  expect(menu()).toHaveLength(1);
});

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

function galleryItem(id: string, items: { filename: string; width: number; height: number }[]) {
  return withRowFields({
    ...message(id, '@alice:example.test', 'Alice'),
    content: {
      kind: 'gallery',
      body: '',
      html: '',
      items: items.map(({ filename, width, height }) => ({
        kind: 'image',
        filename,
        caption: null,
        source: JSON.stringify({ Plain: 'mxc://example.test/history-image' }),
        mime: 'image/png',
        width,
        height,
        size: null,
        blurhash: null,
        thumbnail: null,
        spoiler: null,
        alt: null,
      })),
    },
  }) as TimelineItemView;
}

for (const [name, width] of [
  ['desktop', 1280],
  ['mobile', 390],
] as const) {
  test(`a forwarded gallery keeps its label above the media on ${name}`, async () => {
    await page.viewport(width, 900);
    Object.assign(core, { fetchMedia: vi.fn(widePng) });
    await mountItem({
      ...galleryItem('forwarded', [
        { filename: 'one', width: 800, height: 600 },
        { filename: 'two', width: 800, height: 600 },
      ]),
      forwarded: {
        sender: null,
        content_valid: null,
        room_id: '!random:example.test',
        room_name: null,
        event_id: '$original',
        timestamp: null,
      },
      read_by: ['@bob:example.test'],
    });

    await expect.poll(() => document.querySelector('.gallery img')).not.toBeNull();
    const label = document.querySelector('.forwarded')?.getBoundingClientRect();
    const gallery = document.querySelector('.gallery')?.getBoundingClientRect();
    if (!label || !gallery) throw new Error('forwarded gallery missing');
    expect(gallery.y).toBeGreaterThanOrEqual(label.y + label.height);
  });
}

test('an emote in the bubble layout has no bubble around its text', async () => {
  const emote = message('bubble-emote', '@alice:example.test', 'Alice');
  if (emote.content.kind !== 'message') throw new Error('expected a message');
  emote.content = { ...emote.content, msgtype: 'emote', html: 'waves' };
  await mountItem(emote, 'bubble');

  const body = document.querySelector('.emote .formatted-body');
  if (!body) throw new Error('the emote body is not rendered');
  const style = getComputedStyle(body);
  expect(style.backgroundColor).toBe('rgba(0, 0, 0, 0)');
  expect(style.display).toBe('inline');
});

test('your own action in the bubble layout sits on the right', async () => {
  await page.viewport(1280, 900);
  const poke = withRowFields({
    ...message('bubble-poke', '@e2e:example.test', 'E2E User'),
    content: { kind: 'cute', cute_type: 'poke', body: '👉' },
    is_own: true,
  });
  await mountItem(poke, 'bubble');

  const row = document.querySelector('.state');
  const icon = row?.querySelector('.state-icon');
  const time = row?.querySelector('.state-time');
  if (!row || !icon || !time) throw new Error('the action row is not rendered');
  const bounds = row.getBoundingClientRect();
  expect(icon.getBoundingClientRect().right).toBeCloseTo(bounds.right, 0);
  expect(time.getBoundingClientRect().left).toBeCloseTo(bounds.left, 0);
});

test('an edited message keeps its marker on the body line', async () => {
  await page.viewport(1280, 900);
  const plain = message('marker-plain', '@alice:example.test', 'Alice');
  const edited = message('marker-edited', '@alice:example.test', 'Alice');
  if (edited.content.kind !== 'message') throw new Error('expected a message');
  edited.content = { ...edited.content, edited: true };
  await mountItem(plain);
  await mountItem(edited);

  const heights = [...document.querySelectorAll('article.message')].map(
    (row) => row.getBoundingClientRect().height
  );
  expect(heights).toHaveLength(2);
  expect(heights[1]).toBeCloseTo(heights[0] ?? 0, 0);
  expect(document.querySelectorAll('.edited, [class*="edited"]').length).toBeGreaterThan(0);
});

test.each([
  ['subtext', '<sub data-md="-#">small print</sub>'],
  ['a paragraph', '<p>first</p><p>second</p>'],
])('the edited marker stays on the last line after %s', async (_, html) => {
  await page.viewport(1280, 900);
  const edited = message('marker-block', '@alice:example.test', 'Alice');
  if (edited.content.kind !== 'message') throw new Error('expected a message');
  edited.content = { ...edited.content, html, edited: true };
  await mountItem(edited);

  const last = document.querySelector('.formatted-body > :last-child');
  const marker = document.querySelector('.edited');
  if (!last || !marker) throw new Error('missing the body or the marker');
  expect(marker.getBoundingClientRect().top).toBeLessThan(last.getBoundingClientRect().bottom);
});

test('a long handle in a narrow row gives way to the sender name', async () => {
  await page.viewport(1280, 900);
  document.body.style.width = '320px';
  await mountItem(
    message('narrow-row', '@a-rather-long-handle-for-a-narrow-panel:example.test', 'Alice Lidell')
  );
  await document.fonts.ready;

  const name = document.querySelector('.sender-identity-name');
  const time = document.querySelector('.message-details time');
  if (!name || !time) throw new Error('missing the sender name or the time');
  expect(name.scrollWidth).toBeLessThanOrEqual(name.clientWidth);
  expect(time.getBoundingClientRect().right).toBeLessThanOrEqual(320);
});

test('a grouped message shows its time in the avatar gutter when every time is shown', async () => {
  setPreference('showAllTimestamps', true);
  try {
    const screen = await mountItem(message('second', '@alice:example.test', 'Alice'), 'modern', {
      collapsed: true,
    });
    screen.container.style.paddingInline = 'var(--page-gutter)';
    const time = screen.container.querySelector<HTMLElement>('.collapsed-time time');
    const body = screen.container.querySelector<HTMLElement>('.message-main');
    if (!time || !body) throw new Error('Missing grouped message time');

    expect(time.getBoundingClientRect().left).toBeGreaterThanOrEqual(0);
    expect(time.getBoundingClientRect().right).toBeLessThanOrEqual(
      body.getBoundingClientRect().left
    );
  } finally {
    setPreference('showAllTimestamps', false);
  }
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

test('the context menu opens the reaction board as a popover at the pointer, not a sheet', async () => {
  await page.viewport(900, 900);
  document.body.style.paddingTop = '560px';
  const screen = await mountItem(message('menu-5', '@alice:example.test', 'Alice'), 'modern', {
    onToggleReaction: vi.fn(),
  });
  const row = document.querySelector<HTMLElement>('article.message');
  if (!row) throw new Error('the message row is not rendered');
  const box = row.getBoundingClientRect();
  const point = { x: box.width / 2, y: box.height - 4 };

  await userEvent.click(screen.getByRole('article').first(), { button: 'right', position: point });
  await userEvent.click(
    screen.getByRole('menu').getByRole('button', { name: 'Add reaction', exact: true })
  );

  await expect.poll(() => document.querySelector('.reaction-picker')).not.toBeNull();
  expect(document.querySelector('.dialog-content-sheet')).toBeNull();
  const board = document.querySelector('.reaction-picker')?.getBoundingClientRect();
  if (!board) throw new Error('the reaction popover is not rendered');
  expect(Math.abs(board.right - (box.left + point.x))).toBeLessThan(48);
  expect(Math.abs(board.bottom - (box.top + point.y))).toBeLessThan(48);
});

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

test('dismissing reaction details on a phone leaves no message menu open', async () => {
  await page.viewport(390, 844);
  const onToggleReaction = vi.fn();
  await mountItem(
    {
      ...message('reaction-menu', '@alice:example.test', 'Alice'),
      reactions: [{ key: '👍', senders: ['@alice:example.test'] }],
    },
    'modern',
    { onToggleReaction }
  );
  const row = document.querySelector<HTMLElement>('article.message');
  const reaction = document.querySelector<HTMLElement>('button.reaction');
  if (!row || !reaction) throw new Error('the message row is not rendered');
  const details = page.getByRole('dialog', { name: 'View reactions', exact: true });
  const actions = page.getByRole('dialog', { name: 'More actions', exact: true });
  const requireBackdrop = () => {
    const backdrop = document.querySelector<HTMLElement>('.dialog-backdrop');
    if (!backdrop) throw new Error('the backdrop is not rendered');
    return backdrop;
  };
  const touch = (target: HTMLElement, type: string, init: PointerEventInit = {}) =>
    target.dispatchEvent(
      new PointerEvent(type, { bubbles: true, pointerType: 'touch', isPrimary: true, ...init })
    );

  touch(reaction, 'pointerdown');
  await expect.element(details).toBeVisible();
  reaction.dispatchEvent(
    new PointerEvent('contextmenu', { bubbles: true, cancelable: true, pointerType: 'touch' })
  );
  touch(reaction, 'pointerup');
  await expect.element(actions).not.toBeInTheDocument();

  await userEvent.click(page.elementLocator(requireBackdrop()), {
    position: { x: 195, y: 100 },
  });
  await expect.element(details).not.toBeInTheDocument();
  await expect.element(actions).not.toBeInTheDocument();
  expect(document.querySelector('.message-menu')).toBeNull();
  expect(onToggleReaction).not.toHaveBeenCalled();

  touch(reaction, 'pointerdown');
  touch(reaction, 'pointerup');
  await vi.waitFor(() => {
    reaction.click();
    expect(onToggleReaction).toHaveBeenCalledTimes(1);
  });

  touch(row, 'pointerdown');
  await expect.element(actions).toBeVisible();
  touch(row, 'pointerup');
  await expect.element(details).not.toBeInTheDocument();
});

test('the browser names a hovered follow-up message by its sender and text', async () => {
  const screen = await render(TimelineItemHarness, {
    core,
    item: {
      item: message('named', '@bob:example.test', 'Bob'),
      collapsed: true,
      onReply: vi.fn(),
    },
  });
  await userEvent.hover(screen.getByRole('article'));
  await expect.element(screen.getByRole('button', { name: 'Reply' })).toBeInTheDocument();

  const session: CDPSession = cdp();
  const { frameTree } = await session.send('Page.getFrameTree');
  const trees = await Promise.all(
    [frameTree, ...(frameTree.childFrames ?? [])].map(({ frame }) =>
      session.send('Accessibility.getFullAXTree', { frameId: frame.id })
    )
  );
  const article = trees
    .flatMap(({ nodes }) => nodes)
    .find((node) => node.role?.value === 'article');
  expect(article?.name?.value).toMatch(/^Bob Message from Bob /);
});
