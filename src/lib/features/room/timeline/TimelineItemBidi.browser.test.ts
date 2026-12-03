import { afterEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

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

afterEach(async () => {
  await page.viewport(414, 800);
});

const wide = 'This English paragraph is long enough to widen the message block well past the rest';

const cases: { label: string; html: string; edited?: boolean; sides: Record<string, string> }[] = [
  {
    label: 'mixed paragraphs',
    html: `<p>${wide}</p><p>سلام دنیا ۱۲۳ hello</p><p>Sable یک کلاینت است</p>`,
    sides: { [wide]: 'left', 'سلام دنیا ۱۲۳ hello': 'right', 'Sable یک کلاینت است': 'left' },
  },
  {
    label: 'list and quote',
    html: `<p>${wide}</p><ul><li>مورد اول with English</li></ul><blockquote>نقل قول ۴۵۶</blockquote>`,
    sides: { 'مورد اول with English': 'right', 'نقل قول ۴۵۶': 'right' },
  },
  {
    label: 'line break',
    html: `${wide}<br>مرحبا بالعالم 2026`,
    sides: { [wide]: 'left', 'مرحبا بالعالم 2026': 'right' },
  },
  {
    label: 'edited',
    html: `<p>${wide}</p><p>ویرایش شده ۷۸۹</p>`,
    edited: true,
    sides: { 'ویرایش شده ۷۸۹': 'right' },
  },
];

function message(id: string, html: string, edited: boolean, own: boolean, receipts: boolean) {
  return withRowFields({
    id,
    event_id: `$${id}:example.test`,
    transaction_id: null,
    send_state: null,
    sender: own ? '@e2e:example.test' : '@alice:example.test',
    sender_name: own ? 'Me' : 'Alice',
    sender_avatar: null,
    timestamp: 1_700_000_000_000,
    content: { kind: 'message', body: html, html, msgtype: 'text', edited, jumbo: null },
    in_reply_to: null,
    thread_root: null,
    thread_summary: null,
    reactions: [],
    is_own: own,
    read_by: receipts ? ['@bob:example.test'] : [],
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

function sidesOf(row: Element, texts: string[]): Record<string, string> {
  const blockOf = (element: Element): Element => {
    let current: Element | null = element;
    while (current && getComputedStyle(current).display.startsWith('inline'))
      current = current.parentElement;
    return current ?? element;
  };
  const result: Record<string, string> = {};
  const walker = document.createTreeWalker(
    row.querySelector('.formatted-body') ?? row,
    NodeFilter.SHOW_TEXT
  );
  for (let text = walker.nextNode(); text; text = walker.nextNode()) {
    const content = text.textContent?.trim() ?? '';
    if (!texts.includes(content) || !text.parentElement) continue;
    const range = document.createRange();
    range.selectNodeContents(text);
    const line = range.getBoundingClientRect();
    const block = blockOf(text.parentElement);
    const style = getComputedStyle(block);
    const box = block.getBoundingClientRect();
    const left = line.left - box.left - parseFloat(style.paddingLeft);
    const right = box.right - parseFloat(style.paddingRight) - line.right;
    result[content] = right < left ? 'right' : 'left';
  }
  return result;
}

for (const layout of ['modern', 'compact', 'bubble'] as const) {
  for (const receipts of [false, true]) {
    for (const own of [false, true]) {
      test(`${layout} layout aligns each paragraph to its own direction${receipts ? ' beside inline receipts' : ''} (${own ? 'sent' : 'received'})`, async () => {
        await page.viewport(1100, 900);
        Object.assign(core, { userProfile: vi.fn().mockRejectedValue(new Error('no profile')) });
        for (const { label, html, edited = false, sides } of cases) {
          const id = `bidi-${label.replaceAll(' ', '-')}`;
          const screen = await render(TimelineItemHarness, {
            core,
            item: {
              item: message(id, html, edited, own, receipts),
              collapsed: false,
              layout,
              alignOwn: true,
            },
          });
          if (receipts) {
            await vi.waitFor(() => {
              expect(screen.container.querySelector('.read-receipt-stack')).not.toBeNull();
            });
          }
          const row = screen.container.querySelector('.message');
          if (!row) throw new Error(`no row for ${label}`);
          expect(sidesOf(row, Object.keys(sides)), label).toEqual(sides);
          await screen.unmount();
        }
      });
    }
  }
}
