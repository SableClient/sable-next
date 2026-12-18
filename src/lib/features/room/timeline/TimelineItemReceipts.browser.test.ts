import type { ComponentProps } from 'svelte';
import { afterEach, expect, onTestFinished, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

import type { TimelineItemView } from '#src/generated/protocol';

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

import TimelineItemHarness from './TimelineItemHarness.test.svelte';
import { withRowFields } from '#lib/features/room/timeline/row-fixtures.js';
import { setPreference } from '#lib/settings/preferences.svelte.js';

afterEach(async () => {
  await page.viewport(414, 800);
  setPreference('urlPreviews', false);
  setPreference('encryptedUrlPreviews', false);
});

const WRAPPED = `Receipted ${'and wrapped '.repeat(12)}`;
const TWO_READERS = ['@bob:example.test', '@carol:example.test'];
const FOUR_READERS = [...TWO_READERS, '@dave:example.test', '@erin:example.test'];

function item(id: string, body: string, patch: Partial<TimelineItemView> = {}): TimelineItemView {
  return withRowFields({
    id,
    event_id: `$${id}:example.test`,
    transaction_id: null,
    send_state: null,
    sender: '@bob:example.test',
    sender_name: 'Bob',
    sender_avatar: null,
    timestamp: 1_700_000_000_000,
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
    ...patch,
  });
}

async function mountItem(
  view: TimelineItemView,
  props: {
    layout?: 'modern' | 'compact' | 'bubble';
    alignOwn?: boolean;
    members?: ComponentProps<typeof TimelineItemHarness>['item']['members'];
  } = {},
  { settle = true }: { settle?: boolean } = {}
) {
  Object.assign(core, { userProfile: vi.fn().mockRejectedValue(new Error('no profile')) });
  const screen = await render(TimelineItemHarness, {
    core,
    item: { item: view, collapsed: false, ...props },
  });
  screen.container.dataset.itemId = view.id;
  if (view.read_by.length === 0) return screen;
  await vi.waitFor(() => {
    expect(
      document.querySelector(`[data-item-id="${view.id}"] .read-receipt-stack`)
    ).not.toBeNull();
  });
  if (settle) await settled(view.id);
  return screen;
}

async function settled(itemId: string): Promise<void> {
  const height = () =>
    document.querySelector(`[data-item-id="${itemId}"] .message`)?.getBoundingClientRect().height;
  let previous = Number.NaN;
  let steady = 0;
  while (steady < 5) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const current = height();
    steady = current === previous ? steady + 1 : 0;
    previous = current ?? Number.NaN;
  }
}

interface RowBox {
  badge: { top: number; bottom: number; left: number; right: number; height: number };
  body: { bottom: number; right: number };
  lastLine: { right: number };
  time: { right: number } | null;
  content: { right: number; bottom: number };
}

function measure(itemId: string): RowBox {
  const row = document.querySelector(`[data-item-id="${itemId}"]`);
  if (!row) throw new Error(`no rendered row for ${itemId}`);
  const content = row.querySelector('.message-content');
  const body = row.querySelector('.formatted-body');
  const badge = row.querySelector('.read-receipt-stack');
  const time = row.querySelector('header time');
  if (!content || !body || !badge) throw new Error(`row ${itemId} has no receipt layout`);
  const box = (element: Element) => element.getBoundingClientRect();
  return {
    badge: {
      top: box(badge).top,
      bottom: box(badge).bottom,
      left: box(badge).left,
      right: box(badge).right,
      height: box(badge).height,
    },
    body: { bottom: box(body).bottom, right: box(body).right },
    lastLine: { right: [...body.getClientRects()].at(-1)?.right ?? box(body).right },
    time: time ? { right: box(time).right } : null,
    content: { right: box(content).right, bottom: box(content).bottom },
  };
}

function lineCount(itemId: string): number {
  const body = document.querySelector(`[data-item-id="${itemId}"] .formatted-body`);
  if (!body) throw new Error('no body');
  const range = document.createRange();
  range.selectNodeContents(body);
  return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
}

function coversText(itemId: string): boolean {
  const text = document.querySelector(`[data-item-id="${itemId}"] .formatted-body`);
  const badge = document
    .querySelector(`[data-item-id="${itemId}"] .read-receipt-stack`)
    ?.getBoundingClientRect();
  if (!text || !badge) throw new Error('missing body or badge');
  const range = document.createRange();
  range.selectNodeContents(text);
  return [...range.getClientRects()].some(
    (rect) =>
      rect.width > 0 &&
      rect.right > badge.left + 0.5 &&
      rect.left < badge.right - 0.5 &&
      rect.bottom > badge.top + 0.5 &&
      rect.top < badge.bottom - 0.5
  );
}

test('the compact layout keeps the badge in the corner clear of the text', async () => {
  await page.viewport(390, 780);
  await mountItem(item('receipted', WRAPPED, { read_by: TWO_READERS }), { layout: 'compact' });

  const receipted = measure('receipted');
  expect(Math.abs(receipted.badge.right - receipted.content.right)).toBeLessThanOrEqual(1);
  expect(coversText('receipted')).toBe(false);
  expect(Math.abs(receipted.badge.bottom - receipted.content.bottom)).toBeLessThanOrEqual(1);
});

test('a receipt badge sits beside the last line and leaves the timestamp on the right', async () => {
  await page.viewport(390, 780);
  await mountItem(item('plain', WRAPPED));
  const plain = document.querySelector('[data-item-id="plain"] header time');
  expect(document.querySelector('[data-item-id="plain"] .read-receipt-stack')).toBeNull();
  const plainRight = plain?.getBoundingClientRect().right;

  await mountItem(item('receipted', WRAPPED, { read_by: FOUR_READERS }));
  const receipted = measure('receipted');

  expect(receipted.badge.height).toBeGreaterThan(0);
  expect(Math.abs(receipted.badge.right - receipted.content.right)).toBeLessThanOrEqual(1);
  expect(receipted.lastLine.right).toBeLessThanOrEqual(receipted.badge.left);
  if (plainRight !== undefined && receipted.time) {
    expect(Math.abs(receipted.time.right - plainRight)).toBeLessThanOrEqual(1);
  }
  expect(receipted.badge.top).toBeLessThan(receipted.body.bottom);
  expect(Math.abs(receipted.badge.bottom - receipted.content.bottom)).toBeLessThanOrEqual(1);
  expect(receipted.content.bottom - receipted.body.bottom).toBeLessThanOrEqual(2);

  const overflow = document.querySelector<HTMLElement>(
    '[data-item-id="receipted"] .read-receipt-stack .overflow'
  );
  if (!overflow) throw new Error('no overflow control');
  const box = overflow.getBoundingClientRect();
  const after = getComputedStyle(overflow, '::after');
  expect(
    box.height - Number.parseFloat(after.top) - Number.parseFloat(after.bottom)
  ).toBeGreaterThanOrEqual(28);
});

test('an emote-only message keeps the badge on its bottom edge', async () => {
  await page.viewport(390, 780);
  const base = item('receipted', ':party:');
  await mountItem({
    ...base,
    content: {
      ...base.content,
      html: '<img src="mxc://example.test/emote" alt=":party:" title=":party:" />',
    } as TimelineItemView['content'],
    read_by: TWO_READERS,
  });

  const receipted = measure('receipted');
  expect(Math.abs(receipted.badge.bottom - receipted.content.bottom)).toBeLessThanOrEqual(1);
  expect(receipted.badge.height).toBeLessThanOrEqual(30);
});

for (const code of ['let x = 1;\n', '    nested();\n']) {
  test(`a collapsed code block keeps the badge below it (${JSON.stringify(code)})`, async () => {
    await page.viewport(600, 780);
    const base = item('code', 'code');
    await mountItem({
      ...base,
      content: {
        ...base.content,
        html: `<pre><code>${code.repeat(30)}</code></pre>`,
      } as TimelineItemView['content'],
      read_by: TWO_READERS,
    });

    const row = document.querySelector('[data-item-id="code"]');
    const block = row?.querySelector('.code-block')?.getBoundingClientRect();
    const badge = row?.querySelector('.read-receipt-stack')?.getBoundingClientRect();
    if (!block || !badge) throw new Error('no code block or badge');
    expect(badge.top).toBeGreaterThanOrEqual(block.bottom - 0.5);
  });
}

test('a short receipted bubble keeps its text on one line', async () => {
  await page.viewport(390, 780);
  await mountItem(item('receipted', 'miam miam', { read_by: TWO_READERS }), { layout: 'bubble' });
  await mountItem(item('own-receipted', 'miam miam', { is_own: true, read_by: TWO_READERS }), {
    layout: 'bubble',
  });

  for (const id of ['receipted', 'own-receipted']) {
    expect(lineCount(id)).toBe(1);
  }
});

for (const own of [false, true]) {
  for (const [id, body] of [
    ['short', 'should be a simple fix'],
    ['wide', WRAPPED],
  ] as const) {
    test(`a ${id} bubble lines its receipt up with the timeline end (own: ${String(own)})`, async () => {
      await page.viewport(390, 780);
      const rowId = `${own ? 'own-' : ''}${id}`;
      await mountItem(item(rowId, body, { is_own: own, read_by: TWO_READERS }), {
        layout: 'bubble',
      });

      const row = document.querySelector(`[data-item-id="${rowId}"]`);
      const bubble = row?.querySelector('.formatted-body')?.getBoundingClientRect();
      const badge = row?.querySelector('.read-receipt-stack')?.getBoundingClientRect();
      const main = row?.querySelector('.message-main')?.getBoundingClientRect();
      if (!bubble || !badge || !main) throw new Error('no box');
      expect(badge.top).toBeGreaterThanOrEqual(bubble.bottom);
      expect(Math.abs(badge.right - main.right)).toBeLessThanOrEqual(1);
    });
  }
}

test('a short receipted notice keeps its text on one line', async () => {
  await page.viewport(390, 780);
  const base = item('receipted-notice', 'miam miam');
  await mountItem(
    {
      ...base,
      content: {
        ...base.content,
        html: '<p>miam miam</p>',
        msgtype: 'notice',
      } as TimelineItemView['content'],
      read_by: TWO_READERS,
    },
    { layout: 'bubble' }
  );

  expect(lineCount('receipted-notice')).toBe(1);
});

for (const alignOwn of [true, false]) {
  test(`a long receipted bubble keeps its width cap (align own: ${String(alignOwn)})`, async () => {
    await page.viewport(1600, 900);
    const long = 'long message that goes on and on '.repeat(60);
    await mountItem(item('own-long', long, { is_own: true, read_by: TWO_READERS }), {
      layout: 'bubble',
      alignOwn,
    });

    const body = document
      .querySelector('[data-item-id="own-long"] .formatted-body')
      ?.getBoundingClientRect();
    if (!body) throw new Error('no box');
    expect(body.width).toBeLessThanOrEqual(801);
  });
}

test('own trailing reactions share a line with a wide receipt stack', async () => {
  await page.viewport(500, 800);
  await mountItem(
    item('own-reacted', 'hello there', {
      is_own: true,
      reactions: [{ key: '👍', senders: ['@bob:example.test'] }] as TimelineItemView['reactions'],
      read_by: FOUR_READERS,
    }),
    { layout: 'bubble' }
  );

  const row = document.querySelector('[data-item-id="own-reacted"]');
  await vi.waitFor(() => {
    const reactions = row?.querySelector('.reactions')?.getBoundingClientRect();
    const badge = row?.querySelector('.read-receipt-stack')?.getBoundingClientRect();
    if (!reactions || !badge) throw new Error('layout not ready');
    expect(Math.abs(badge.bottom - reactions.bottom)).toBeLessThanOrEqual(1);
    expect(badge.left - reactions.right).toBeGreaterThanOrEqual(0);
  });
});

test('a receipt sits on or below the last line without covering text', async () => {
  onTestFinished(() => {
    document.documentElement.style.removeProperty('--text-scale');
  });
  await page.viewport(390, 780);
  for (const scale of ['1', '0.75']) {
    document.documentElement.style.setProperty('--text-scale', scale);
    for (const unit of ['word ', 'adsf']) {
      for (let length = 20; length <= 100; length += 1) {
        const body = unit.repeat(40).slice(0, length).trim();
        const screen = await mountItem(
          item('general-18', body, { read_by: ['@bob:example.test'] }),
          {},
          { settle: false }
        );
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const content = document.querySelector('[data-item-id="general-18"] .message-content');
        const text = document.querySelector('[data-item-id="general-18"] .formatted-body');
        const badge = document
          .querySelector('[data-item-id="general-18"] .read-receipt-stack')
          ?.getBoundingClientRect();
        if (!content || !text || !badge) throw new Error('missing content, body or badge');
        const range = document.createRange();
        range.selectNodeContents(text);
        const lastLine = [...range.getClientRects()].filter((rect) => rect.width > 0).at(-1);
        const label = `${unit.trim()} x ${String(length)} at ${scale}`;
        expect(coversText('general-18'), label).toBe(false);
        expect(badge.bottom, label).toBeGreaterThanOrEqual((lastLine?.bottom ?? 0) - 1);
        expect(
          Math.abs(badge.right - content.getBoundingClientRect().right),
          label
        ).toBeLessThanOrEqual(1);
        await screen.unmount();
      }
    }
  }
}, 240_000);

test('the text wraps the same for one reader as for many', async () => {
  await page.viewport(1280, 720);
  const readers = [...FOUR_READERS, '@frank:example.test', '@gina:example.test'];
  for (let length = 60; length <= 140; length += 1) {
    const body = 'word '.repeat(40).slice(0, length).trim();
    const widths: number[] = [];
    for (const count of [1, 2, 4, 6]) {
      const screen = await mountItem(
        item('general-19', body, { read_by: readers.slice(0, count) }),
        {},
        { settle: false }
      );
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const text = document.querySelector('[data-item-id="general-19"] .formatted-body');
      if (!text) throw new Error('missing body');
      const range = document.createRange();
      range.selectNodeContents(text);
      widths.push(new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size);
      await screen.unmount();
    }
    expect(new Set(widths).size, `length ${String(length)}: ${widths.join(',')}`).toBe(1);
  }
}, 120_000);

for (const layout of ['modern', 'compact', 'bubble'] as const) {
  test(`the ${layout} layout keeps the badge off text in either direction`, async () => {
    await page.viewport(414, 800);
    for (const [dir, body] of [
      ['ltr', 'سلام دنیا'],
      ['ltr', `سلام ${'دنیا و بیشتر '.repeat(10)}`],
      ['ltr', 'Sable یک کلاینت است'],
      ['ltr', 'hello there<br>سلام دنیا'],
      ['ltr', '<p>hello there</p><p>سلام دنیا</p>'],
      ['rtl', 'سلام دنیا<br>hello there'],
      ['rtl', 'سلام دنیا'],
      ['rtl', 'hello world'],
      ['rtl', `hello ${'and more words '.repeat(10)}`],
    ]) {
      document.documentElement.dir = dir;
      const screen = await mountItem(item('rtl', body, { read_by: TWO_READERS }), { layout });
      const text = document.querySelector('[data-item-id="rtl"] .formatted-body');
      const badge = document.querySelector('[data-item-id="rtl"] .read-receipt-stack');
      if (!text || !badge) throw new Error('missing body or badge');
      const range = document.createRange();
      range.selectNodeContents(text);
      const badgeBox = badge.getBoundingClientRect();
      expect(
        [...range.getClientRects()].some(
          (rect) =>
            rect.width > 0 &&
            rect.right > badgeBox.left + 0.5 &&
            rect.left < badgeBox.right - 0.5 &&
            rect.bottom > badgeBox.top + 0.5 &&
            rect.top < badgeBox.bottom - 0.5
        ),
        `${dir}: ${body}`
      ).toBe(false);
      await screen.unmount();
    }
    document.documentElement.dir = 'ltr';
  });
}

test.each(['modern', 'compact'] as const)(
  'the %s layout keeps the badge clear of the message shield',
  async (layout) => {
    await page.viewport(390, 780);
    await mountItem(
      item('shielded', 'Short', {
        thread_root: '$root:example.test',
        read_by: TWO_READERS,
        shield: { code: 'sent_in_clear', critical: true },
      }),
      { layout }
    );

    const row = document.querySelector('[data-item-id="shielded"]');
    const shield = row?.querySelector('.message-crypto-status')?.getBoundingClientRect();
    const badge = row?.querySelector('.read-receipt-stack')?.getBoundingClientRect();
    if (!shield || !badge) throw new Error('no shield or badge');
    const overlaps =
      badge.left < shield.right &&
      shield.left < badge.right &&
      badge.top < shield.bottom &&
      shield.top < badge.bottom;
    expect(overlaps).toBe(false);
  }
);

const MANY_READERS = Array.from(
  { length: 38 },
  (_, index) => `@reader${String(index)}:example.test`
);

function boxesOverlap(a: DOMRect, b: DOMRect): boolean {
  return (
    a.left < b.right - 0.5 &&
    a.right > b.left + 0.5 &&
    a.top < b.bottom - 0.5 &&
    a.bottom > b.top + 0.5
  );
}

function rowHeight(itemId: string): number {
  const message = document.querySelector(`[data-item-id="${itemId}"] .message`);
  if (!message) throw new Error('no message');
  return Math.round(message.getBoundingClientRect().height);
}

for (const layout of ['modern', 'compact', 'bubble'] as const) {
  test(`${layout} receipts do not overlap wrapped reactions`, async () => {
    const reactions = [
      "I'm updating my server",
      "/query nex I'm updating",
      '😂',
      'what.',
      '🐟',
      '🤨',
      '😭',
      '👍',
      'PDU in invite state (index 1) violates the room event format',
    ].map((key) => ({ key, senders: MANY_READERS.slice(0, 14) }));

    for (const width of [320, 390, 1280]) {
      await page.viewport(width, 900);
      for (const own of [false, true]) {
        for (const count of [1, 38]) {
          const screen = await mountItem(
            item('reacted', 'Hello everyone', {
              is_own: own,
              reactions,
              read_by: MANY_READERS.slice(0, count),
            }),
            { layout }
          );
          const row = document.querySelector('[data-item-id="reacted"] .message');
          const badge = row?.querySelector('.read-receipt-stack')?.getBoundingClientRect();
          if (!row || !badge) throw new Error('missing receipt');
          const overlap = [...row.querySelectorAll('.reaction, .add-reaction')].some((reaction) =>
            boxesOverlap(reaction.getBoundingClientRect(), badge)
          );
          expect(overlap, `${String(width)}px, own=${String(own)}, readers=${String(count)}`).toBe(
            false
          );
          await screen.unmount();
        }
      }
    }
  }, 60_000);
}

function member(userId: string, name: string) {
  return {
    user_id: userId,
    display_name: name,
    avatar_url: null,
    real_name: name,
    real_avatar_url: null,
    power_level: 0,
    membership: 'join' as const,
    member_ts: null,
    kicked: false,
    service: false,
  };
}

test('copying a receipted message by triple-click copies its text alone', async () => {
  const readers = Array.from({ length: 6 }, (_, index) => `@reader${String(index)}:example.test`);
  await mountItem(item('copy', 'i will do it', { read_by: readers }), {
    members: readers.map((id, index) => member(id, `Reader ${String(index)}`)),
  });

  const body = document.querySelector('[data-item-id="copy"] .formatted-body');
  if (!body) throw new Error('no body');
  await userEvent.tripleClick(body);
  const selection = getSelection();
  expect(selection?.toString() ?? '').toMatch(/^i will do it\s*$/);
  const stack = document.querySelector('[data-item-id="copy"] .read-receipt-stack');
  if (!stack || !selection?.rangeCount) throw new Error('no receipts or selection');
  expect(selection.getRangeAt(0).intersectsNode(stack)).toBe(false);
});

test('bubble receipts sit beside trailing reactions on either side', async () => {
  await page.viewport(414, 800);
  for (const own of [false, true]) {
    const reacted = item('reacted', 'hello there', {
      is_own: own,
      reactions: [{ key: '👍', senders: ['@bob:example.test'] }] as TimelineItemView['reactions'],
    });
    const plain = await mountItem(reacted, { layout: 'bubble' });
    await settled('reacted');
    const plainHeight = rowHeight('reacted');
    await plain.unmount();
    const receipted = await mountItem(
      { ...reacted, read_by: ['@bob:example.test'] },
      { layout: 'bubble' }
    );
    expect(rowHeight('reacted'), String(own)).toBe(plainHeight);
    await receipted.unmount();
  }
});

async function avatarPng(opaque: boolean): Promise<Uint8Array<ArrayBuffer>> {
  const canvas = new OffscreenCanvas(96, 96);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No canvas context');
  if (opaque) {
    context.fillStyle = '#ff0000';
    context.fillRect(0, 0, 96, 96);
  } else {
    context.fillStyle = '#ffffff';
    context.fillRect(32, 32, 32, 32);
  }
  return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
}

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

test('transparent avatars cover the preceding avatar', async () => {
  await parkPointer();
  const [opaque, transparent] = await Promise.all([avatarPng(true), avatarPng(false)]);
  Object.assign(core, {
    fetchMedia: vi.fn((source: string) =>
      Promise.resolve(source.endsWith('/transparent') ? transparent : opaque)
    ),
  });
  const members = ['opaque', 'transparent'].map((name) => ({
    user_id: `@${name}:example.test`,
    display_name: name,
    avatar_url: `mxc://example.test/${name}`,
    real_name: name,
    real_avatar_url: `mxc://example.test/${name}`,
    power_level: 0,
    membership: 'join' as const,
    member_ts: null,
    kicked: false,
    service: false,
  }));
  await page.viewport(1280, 800);
  await mountItem(
    item('covered', 'Read this', {
      read_by: ['@opaque:example.test', '@transparent:example.test'],
    }),
    { members }
  );

  const stack = '[data-item-id="covered"] .read-receipt-stack';
  await vi.waitFor(() => {
    const images = [...document.querySelectorAll<HTMLImageElement>(`${stack} .avatar-root img`)];
    expect(images).toHaveLength(2);
    expect(images.every((image) => image.complete && image.naturalWidth > 0)).toBe(true);
  });
  const avatar = [...document.querySelectorAll(`${stack} .avatar-root`)].at(1);
  if (!avatar) throw new Error('Receipt avatar is not rendered');
  const box = avatar.getBoundingClientRect();
  const clip = { x: box.x + 2, y: box.y + box.height / 2 - 2, width: 2, height: 4 };
  const shot = () =>
    page.screenshot({ target: 'page', save: false, base64: true, clip } as Parameters<
      typeof page.screenshot
    >[0]);
  const withPrevious = await shot();
  document
    .querySelector<HTMLElement>(`${stack} .face-slot`)
    ?.style.setProperty('visibility', 'hidden');
  expect(await shot()).toEqual(withPrevious);
});

test('the seen-by list shows each reader time and follows its updates', async () => {
  await page.viewport(1280, 800);
  const timestamp = 1_700_000_000_000;
  const view = item('timed', 'A message with a read receipt', {
    read_by: [...FOUR_READERS, '@frank:example.test'],
    read_timestamps: { '@bob:example.test': timestamp },
  });
  const screen = await mountItem(view);

  await userEvent.click(page.getByRole('button', { name: /Open the list/ }));
  const times = () => [...document.querySelectorAll('.member-user-list time')];
  await vi.waitFor(() => {
    expect(times().map((time) => time.getAttribute('datetime'))).toEqual([
      new Date(timestamp).toISOString(),
    ]);
  });

  await screen.rerender({
    item: {
      item: { ...view, read_timestamps: { '@bob:example.test': timestamp + 60_000 } },
      collapsed: false,
    },
  });
  await vi.waitFor(() => {
    expect(times().map((time) => time.getAttribute('datetime'))).toEqual([
      new Date(timestamp + 60_000).toISOString(),
    ]);
  });
});
