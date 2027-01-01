import { afterEach, expect, test, vi } from 'vitest';
import { commands, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

import type { ComposerContext } from '#lib/composer/composer-context.js';
import type { CoreClient } from '#lib/core/client.svelte.js';
import { preferences, setPreference } from '#lib/settings/preferences.svelte.js';
import { isMacPlatform } from '#lib/ui/shortcuts/global-shortcuts.js';
import { toasts } from '#lib/ui/toasts.svelte.js';
import { CoreError } from '#src/transport';

import Harness from './RoomComposerHarness.test.svelte';

const NEWLINE = '{Shift>}{Enter}{/Shift}';

vi.setConfig({ testTimeout: 30_000 });

function literal(text: string): string {
  return text.replaceAll('{', '{{').replaceAll('[', '[[');
}

declare module 'vitest/browser' {
  interface BrowserCommands {
    emulateReducedMotion: (motion: 'reduce' | 'no-preference') => Promise<void>;
  }
}

const originalReducedMotion = preferences.reducedMotion;

afterEach(async () => {
  document.documentElement.style.removeProperty('--keyboard-height');
  document.body.removeAttribute('style');
  await page.viewport(414, 800);
  setPreference('composerForm', 'tall');
  setPreference('formattingToolbar', false);
  setPreference('composerGifButton', true);
  setPreference('composerStickerButton', true);
  setPreference('richTextComposer', true);
  setPreference('enterForNewline', 'adaptive');
  setPreference('reducedMotion', originalReducedMotion);
  await commands.emulateReducedMotion('reduce');
});

let frequentReactions: string[] = [];

function client(): CoreClient {
  return {
    subscribeEvents: () => () => {},
    commands: {
      roomMembers: () => Promise.resolve([]),
      fetchMedia: () => Promise.resolve(new Uint8Array()),
    },
    rpc: {
      messages: {
        mediaConfig: () => Promise.resolve({ upload_size: 100 * 1024 * 1024 }),
        frequentReactions: () => Promise.resolve(frequentReactions),
        rememberEmoji: () => Promise.resolve(null),
        recentStickers: () => Promise.resolve([]),
        rememberSticker: () => Promise.resolve(null),
      },
      room_state: { botCommands: () => Promise.resolve([]) },
      personas: { list: () => Promise.resolve({ personas: [], selections: [] }) },
      packs: { subscribe: () => Promise.resolve({ subscription: 1, packs: [], state: 'loaded' }) },
      timeline: { unsubscribe: () => Promise.resolve(null) },
    },
  } as unknown as CoreClient;
}

let rooms = 0;

async function mount(
  richText: boolean,
  preferences: Partial<Record<string, unknown>> = {},
  extra: Record<string, unknown> = {}
) {
  rooms += 1;
  setPreference('richTextComposer', richText);
  for (const [key, value] of Object.entries(preferences)) {
    setPreference(key as Parameters<typeof setPreference>[0], value as never);
  }
  const sent: { body: string; formatted: string | null }[] = [];
  const screen = await render(Harness, {
    core: client(),
    rooms: [],
    composer: {
      roomId: `!room${String(rooms)}:example.org`,
      onSend: (_roomId: string, body: string, formatted: string | null) => {
        sent.push({ body, formatted });
        return Promise.resolve();
      },
      onSendAttachment: () => Promise.resolve(),
      onTyping: () => Promise.resolve(),
      ...extra,
    },
  });
  const composer = screen.getByRole('combobox');
  const editor = () => {
    const node = document.querySelector<HTMLElement>('.ProseMirror');
    if (!node) throw new Error('the editor is not rendered');
    return node;
  };
  const firstParagraph = () => {
    const node = editor().querySelector('p');
    if (!node) throw new Error('the editor holds no paragraph');
    return node;
  };
  return { screen, composer, sent, editor, firstParagraph };
}

test.each(['search', 'cell'])(
  'shift+enter keeps focus on the recent emote from %s',
  async (from) => {
    await page.viewport(1280, 900);
    frequentReactions = ['🔥', '👍'];
    try {
      const { screen, composer, editor } = await mount(true);
      await userEvent.click(composer);
      const modifier = isMacPlatform() ? 'Meta' : 'Control';
      await userEvent.keyboard(`{${modifier}>}e{/${modifier}}`);
      const search = screen.getByRole('searchbox');
      await expect.element(search).toHaveFocus();
      await userEvent.keyboard('{ArrowRight}');
      const selected = () => document.querySelector('[data-selected]')?.getAttribute('aria-label');
      const label = selected();
      expect(label).toBeTruthy();
      const cell = screen.getByRole('gridcell', { name: label ?? '', exact: true }).first();
      if (from === 'cell') cell.element().focus();

      await userEvent.keyboard(NEWLINE);

      await expect.element(from === 'search' ? search : cell).toHaveFocus();
      if (from === 'search') expect(selected()).toBe(label);
      await expect.poll(() => editor().textContent).toContain('👍');
      await userEvent.keyboard(NEWLINE);
      await expect.poll(() => editor().textContent.split('👍').length).toBe(3);
    } finally {
      frequentReactions = [];
    }
  }
);

test.for([
  ['**', '<strong>test</strong>'],
  ['*', '<em>test</em>'],
  ['__', '<strong>test</strong>'],
  ['_', '<em>test</em>'],
  ['~~', '<del>test</del>'],
  ['||', '<span data-mx-spoiler="">test</span>'],
  ['`', '<code>test</code>'],
  ['``', '<code>test</code>'],
  ['***', '<strong><em>test</em></strong>'],
])('rich text formats text between %s markers', async ([delimiter, html]) => {
  const { composer, sent, firstParagraph } = await mount(true);

  await userEvent.click(composer);
  await userEvent.keyboard(literal(delimiter + delimiter));
  await userEvent.keyboard('{ArrowLeft}'.repeat(delimiter.length));
  await userEvent.keyboard('test');
  await expect.poll(() => firstParagraph().innerHTML).toBe(html);
  await userEvent.keyboard('{Enter}');
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]?.formatted).toBe(html);
  await expect.poll(() => firstParagraph().textContent).toBe('');
});

test('Markdown mode sends escaped punctuation as literal text', async () => {
  const { composer, sent, editor } = await mount(false);

  for (const [source, formatted] of [
    ['\\*like so*', '<span>*</span>like so<span>*</span>'],
    ['\\`code\\`', '<span>`</span>code<span>`</span>'],
    ['\\$[unixtime 0]', '<span>$</span>[unixtime 0]'],
    ['**bold** and \\*literal*', '<strong>bold</strong> and <span>*</span>literal<span>*</span>'],
  ]) {
    await userEvent.click(composer);
    await userEvent.keyboard(literal(source));
    await expect.poll(() => editor().textContent).toBe(source);
    const before = sent.length;
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => sent.length).toBe(before + 1);
    expect(sent.at(-1)).toEqual({ body: source, formatted });
    await expect.poll(() => editor().textContent).toBe('');
  }
});

test('typed Markdown handles formatting and literal delimiters', async () => {
  for (const [input, html] of [
    ['say ***both*** now', 'say <strong><em>both</em></strong> now'],
    ['__bold__ next', '<strong>bold</strong> next'],
    ['**a*b** next', '<strong>a*b</strong> next'],
    ['\\*literal\\*', '\\*literal\\*'],
    ['---literal', '---literal'],
    ['[label](https://example.org)', '<a href="https://example.org">label</a>'],
    ['``code ` tick`` next', '<code>code ` tick</code> next'],
    ['`code``', '`code``'],
    ['**a `b` c** next', '<strong>a <code>b</code> c</strong> next'],
  ]) {
    const { screen, composer, firstParagraph } = await mount(true);
    await userEvent.click(composer);
    await userEvent.keyboard(literal(input));
    await expect.poll(() => firstParagraph().innerHTML).toBe(html);
    await screen.unmount();
  }
});

test('code fences preserve newlines and indentation', async () => {
  const { composer, editor } = await mount(true);
  const code = () => editor().querySelector('pre code');

  await userEvent.click(composer);
  await userEvent.keyboard('```rust');
  await expect.poll(() => editor().textContent).toBe('```rust');
  await userEvent.keyboard(NEWLINE);
  await expect.poll(() => editor().querySelector('pre')).not.toBeNull();
  await userEvent.keyboard(literal('fn main() {'));
  await userEvent.keyboard(NEWLINE);
  await expect.poll(() => code()?.textContent).toBe('fn main() {\n');
  await userEvent.keyboard(literal('    let x = 1;'));
  await userEvent.keyboard(NEWLINE);
  await expect.poll(() => code()?.textContent).toBe('fn main() {\n    let x = 1;\n');
  await userEvent.keyboard(literal('}'));
  await userEvent.keyboard(NEWLINE);
  await expect.poll(() => code()?.textContent).toBe('fn main() {\n    let x = 1;\n}\n');
  await userEvent.keyboard('```');
  await userEvent.keyboard(NEWLINE);
  await expect.poll(() => code()?.textContent).toBe('fn main() {\n    let x = 1;\n}');
  await userEvent.keyboard('after');

  expect(code()?.textContent).toBe('fn main() {\n    let x = 1;\n}');
  const paragraphs = editor().querySelectorAll('p');
  expect(paragraphs[paragraphs.length - 1]?.textContent).toBe('after');
});

test('leaving a block sends no blank lines or stray breaks', async () => {
  const { screen, composer, sent, editor } = await mount(true);

  for (const [keys, formatted] of [
    [['> quote', NEWLINE, NEWLINE, 'after'], '<blockquote><p>quote</p></blockquote><p>after</p>'],
    [['> quote', NEWLINE], '<blockquote><p>quote</p></blockquote>'],
    [['> quote', NEWLINE, NEWLINE], '<blockquote><p>quote</p></blockquote>'],
    [
      ['- one', NEWLINE, 'two', NEWLINE, NEWLINE, 'after'],
      '<ul><li>one</li><li>two</li></ul><p>after</p>',
    ],
    [['- one', NEWLINE, NEWLINE, NEWLINE], '<ul><li>one</li></ul>'],
  ] as const) {
    await userEvent.click(composer);
    for (const key of keys) await userEvent.keyboard(key);
    const before = sent.length;
    await userEvent.click(screen.getByRole('button', { name: 'Send message' }));
    await expect.poll(() => sent.length).toBe(before + 1);
    expect(sent.at(-1)?.formatted, keys.join(' ⏎ ')).toBe(formatted);
    await expect.poll(() => editor().textContent).toBe('');
  }
});

test('vertical arrows stop on every blank line', async () => {
  const { composer, firstParagraph } = await mount(true);

  await userEvent.click(composer);
  for (const key of [
    '1',
    NEWLINE,
    NEWLINE,
    '2',
    NEWLINE,
    '3',
    NEWLINE,
    '4',
    NEWLINE,
    NEWLINE,
    '5',
  ]) {
    await userEvent.keyboard(key);
  }
  const marked = async () => {
    await userEvent.keyboard('X');
    const text = [...firstParagraph().childNodes]
      .map((node) =>
        node.nodeName === 'BR' && !(node as Element).classList.contains('ProseMirror-trailingBreak')
          ? '|'
          : (node.textContent ?? '')
      )
      .join('');
    await userEvent.keyboard('{Backspace}');
    return text;
  };
  const up: string[] = [];
  for (let step = 0; step < 6; step += 1) {
    await userEvent.keyboard('{ArrowUp}');
    up.push(await marked());
  }
  expect(up[0]).toBe('1||2|3|4|X|5');
  expect(up[4]).toBe('1|X|2|3|4||5');
  await userEvent.keyboard('{ArrowDown}'.repeat(5));
  expect(await marked()).toBe('1||2|3|4|X|5');
});

vi.setConfig({ testTimeout: 30_000 });

test('quick reaction autocomplete selects with Enter or Tab', async () => {
  const onQuickReact = vi.fn(() => Promise.resolve());
  const { screen, composer, sent, editor } = await mount(
    true,
    {},
    { onQuickReact, canReact: true }
  );

  for (const key of ['{Enter}', '{Tab}']) {
    await userEvent.click(composer);
    await userEvent.keyboard('+:joy');
    await expect.element(screen.getByRole('option', { name: ':joy:', exact: true })).toBeVisible();
    await userEvent.keyboard(key);
    await expect.poll(() => editor().textContent).toBe('');
    expect(screen.getByRole('listbox').elements()).toHaveLength(0);
  }
  await expect.poll(() => onQuickReact.mock.calls.length).toBe(2);
  expect(sent).toHaveLength(0);
});

test('the arrow keys move a visible highlight through emote suggestions', async () => {
  const { screen, composer, editor } = await mount(true);
  await userEvent.click(composer);
  await userEvent.keyboard(':sm');
  const options = screen.getByRole('option');
  await expect.poll(() => options.elements().length).toBeGreaterThan(1);

  await userEvent.keyboard('{ArrowDown}');
  const second = options.nth(1);
  await expect.element(second).toHaveAttribute('aria-selected', 'true');
  const node = second.element();
  const row = getComputedStyle(node).backgroundColor;
  const panel = getComputedStyle(node.closest('.autocomplete') ?? node).backgroundColor;
  expect(row).not.toBe(panel);

  const picked = node.querySelector('.unicode-emoji')?.textContent ?? '';
  await userEvent.keyboard('{Enter}');
  await expect.poll(() => editor().textContent).toContain(picked);
});

test('code pasted from an editor keeps its lines and indentation in plain mode', async () => {
  const { composer, editor } = await mount(false);
  await userEvent.click(composer);
  await userEvent.keyboard('```');
  await userEvent.keyboard(NEWLINE);
  const data = new DataTransfer();
  data.setData('text/plain', 'fn main() {\n    let x = 1;\n}');
  data.setData(
    'text/html',
    '<div><div><span>fn main() {</span></div><div><span>    let x = 1;</span></div><div><span>}</span></div></div>'
  );
  composer
    .element()
    .dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
    );

  await expect.poll(() => editor().innerText).toBe('```\nfn main() {\n    let x = 1;\n}');
});

test('a failed send keeps the draft and retries from inside the composer', async () => {
  let fail = true;
  const onSend = vi.fn((_roomId: string, _body: string, _formatted: string | null) =>
    fail ? Promise.reject(new CoreError({ code: 'unavailable' })) : Promise.resolve()
  );
  const { screen, composer, editor } = await mount(true, {}, { onSend });

  await userEvent.click(composer);
  await userEvent.keyboard('still here');
  await userEvent.keyboard('{Enter}');

  const alert = screen.getByRole('alert');
  await expect.element(alert).toBeVisible();
  expect(editor().textContent).toBe('still here');

  fail = false;
  await userEvent.click(alert.getByRole('button', { name: 'Retry' }));

  await expect.poll(() => screen.getByRole('alert').elements()).toHaveLength(0);
  await expect.poll(() => editor().textContent).toBe('');
  expect(onSend).toHaveBeenCalledTimes(2);
});

test('a failed edit comes back with the text that was sent', async () => {
  rooms += 1;
  setPreference('richTextComposer', true);
  const edit: ComposerContext = { kind: 'edit', eventId: '$one:example.org', body: 'typo' };
  let setContext: ((next: ComposerContext | null) => void) | undefined;
  const onSend = vi.fn(async () => {
    setContext?.(null);
    await new Promise((settle) => setTimeout(settle, 0));
    setContext?.(edit);
    throw new CoreError({ code: 'unavailable' });
  });
  const screen = await render(Harness, {
    core: client(),
    rooms: [],
    registerContext: (set: (next: ComposerContext | null) => void) => {
      setContext = set;
    },
    composer: {
      roomId: `!room${String(rooms)}:example.org`,
      context: edit,
      onSend,
      onSendAttachment: () => Promise.resolve(),
      onTyping: () => Promise.resolve(),
    },
  });
  const editor = () => document.querySelector<HTMLElement>('.ProseMirror');
  await expect.poll(() => editor()?.textContent).toBe('typo');

  await userEvent.click(screen.getByRole('combobox'));
  await userEvent.keyboard('{End} fixed{Enter}');

  await expect.element(screen.getByRole('alert')).toBeVisible();
  expect(onSend).toHaveBeenCalledOnce();
  expect(editor()?.textContent).toBe('typo fixed');
});

const SCHEDULE_PRESS_MS = 800;

async function scheduleHarness() {
  const onSchedule = vi.fn(() => Promise.resolve());
  const mounted = await mount(true, {}, { onSchedule });
  const send = () => {
    const node = document.querySelector<HTMLElement>('.composer-send');
    if (!node) throw new Error('the send button is not rendered');
    return node;
  };
  const dialog = () => mounted.screen.getByRole('dialog');
  return { ...mounted, onSchedule, send, dialog };
}

test('a touch hold schedules only after the full delay and swallows its click', async () => {
  const { composer, sent, send, dialog } = await scheduleHarness();
  await userEvent.click(composer);
  await userEvent.keyboard('Later');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  try {
    send().dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', isPrimary: true })
    );
    await vi.advanceTimersByTimeAsync(SCHEDULE_PRESS_MS - 1);
    expect(dialog().elements()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
  } finally {
    vi.useRealTimers();
  }
  await expect.element(dialog()).toBeVisible();
  send().dispatchEvent(
    new PointerEvent('pointerup', { bubbles: true, pointerType: 'touch', isPrimary: true })
  );
  send().dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  expect(sent).toHaveLength(0);
});

test.for([true, false])(
  'each typed line follows its own direction (rich: %s)',
  async (richText) => {
    await page.viewport(1280, 900);
    const { composer, editor } = await mount(richText);
    await userEvent.click(composer);
    await userEvent.keyboard(`سلام دنیا${NEWLINE}hello world`);
    const side = (text: string) => {
      const walker = document.createTreeWalker(editor(), NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.textContent !== text) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const line = range.getBoundingClientRect();
        const box = editor().getBoundingClientRect();
        return line.left - box.left > box.right - line.right ? 'right' : 'left';
      }
      return null;
    };
    await expect.poll(() => side('سلام دنیا')).toBe('right');
    expect(side('hello world')).toBe('left');
  }
);

test('an MSC reference is offered once typed past, Tab links it and Enter sends', async () => {
  const { composer, sent, editor } = await mount(true);
  setPreference('linkMscReferences', 'ask');
  const once = page.getByRole('option').first();

  await userEvent.click(composer);
  await userEvent.keyboard('MSC1{Enter}');
  await expect.poll(() => sent.length).toBe(1);
  expect(sent.at(-1)).toEqual({ body: 'MSC1', formatted: null });

  await userEvent.keyboard('see MSC4444');
  expect(once.query()).toBeNull();
  await userEvent.keyboard('.');
  await expect.element(once).toBeVisible();
  await userEvent.keyboard('{Enter}');
  await expect.poll(() => sent.length).toBe(2);
  expect(sent.at(-1)).toEqual({ body: 'see MSC4444.', formatted: null });

  await userEvent.keyboard('see MSC4444 {Tab}');
  await expect
    .poll(() => editor().querySelector('a')?.getAttribute('href'))
    .toBe('https://msc.sable.moe/4444');
  await userEvent.keyboard('and MSC1 {Escape}{Enter}');
  await expect.poll(() => sent.length).toBe(3);
  expect(sent.at(-1)).toEqual({
    body: 'see MSC4444 and MSC1',
    formatted: 'see <a href="https://msc.sable.moe/4444">MSC4444</a> and MSC1',
  });

  await userEvent.keyboard('MSC2 {ArrowDown}{Tab}');
  await expect.poll(() => editor().querySelector('a')?.textContent).toBe('MSC2');
  const notice = () => toasts.items.at(-1);
  await expect.poll(() => notice()?.action?.label).toBeTruthy();
  await userEvent.keyboard('MSC3 ');
  await expect.poll(() => editor().querySelectorAll('a').length).toBe(2);
  expect(once.query()).toBeNull();

  notice()?.action?.run();
  await userEvent.keyboard('MSC5 ');
  await expect.element(once).toBeVisible();
  setPreference('linkMscReferences', 'ask');
});
