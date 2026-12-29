// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { undo } from 'prosemirror-history';
import { Fragment, Slice } from 'prosemirror-model';
import { AllSelection, NodeSelection, Selection, TextSelection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';

import { preferences } from '#lib/settings/preferences.svelte.js';
import { activeQuery } from '../autocomplete';
import { ComposerEditor, type ComposerEditorOptions } from './composer-editor';
import { composerSchema } from './schema';
import { serializeComposer, serializePlain } from './serialize';

let dispose: (() => void) | undefined;
const defaultUserAgent = navigator.userAgent;

afterEach(() => {
  preferences.enterForNewline = 'send';
  preferences.richTextComposer = true;
  preferences.emoticonToEmoji = false;
  dispose?.();
  dispose = undefined;
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Object.defineProperty(navigator, 'userAgent', { configurable: true, value: defaultUserAgent });
});

function openWith(overrides: Partial<ComposerEditorOptions> = {}): ComposerEditor {
  const host = document.createElement('div');
  document.body.append(host);
  const editor = new ComposerEditor({
    media: { cached: () => undefined, load: () => Promise.resolve('blob:x'), hold: () => () => {} },
    emotes: () => [],
    label: () => 'Send a message',
    listboxId: 'suggestions',
    activeOptionId: () => null,
    editable: () => true,
    onSubmit: () => {},
    onChange: () => {},
    onQuery: () => {},
    onNavigate: () => false,
    onFiles: () => {},
    onLinkRequest: () => {},
    onSpoilerRequest: () => {},
    onSourceToggle: () => {},
    ...overrides,
  });
  dispose = editor.mount(host);
  return editor;
}

function open(): ComposerEditor {
  return openWith();
}

function query(editor: ComposerEditor): { start: number; end: number; sigil: string } {
  const doc = editor.doc();
  if (!doc) throw new Error('no doc');
  const text = doc.textBetween(1, doc.content.size - 1, ' ', ' ');
  const found = activeQuery(text, text.length);
  if (!found) throw new Error(`no query in ${text}`);
  return { ...found, start: found.start + 1, end: text.length + 1 };
}

function view(editor: ComposerEditor): EditorView {
  return (editor as unknown as { view: EditorView }).view;
}

function typeAfterBreak(editor: ComposerEditor, text: string): void {
  const target = view(editor);
  for (const char of text) {
    const { from, to } = target.state.selection;
    const handled = target.someProp('handleTextInput', (handler) =>
      handler(target, from, to, char, () => target.state.tr)
    );
    if (!handled) target.dispatch(target.state.tr.insertText(char, from, to));
  }
}

function surface(): HTMLElement {
  const element = document.querySelector<HTMLElement>('[contenteditable]');
  if (!element) throw new Error('editor surface not found');
  return element;
}

function beforeInput(element: HTMLElement, inputType: string, cancelable = true): Event {
  const event = new Event('beforeinput', { bubbles: true, cancelable });
  Object.assign(event, { inputType });
  element.dispatchEvent(event);
  return event;
}

function setUserAgent(userAgent: string): void {
  Object.defineProperty(navigator, 'userAgent', { configurable: true, value: userAgent });
}

test('committing an emote keeps the text that came before it', () => {
  const editor = open();
  editor.setText('hey :vv');

  const found = query(editor);
  editor.replaceQuery(
    { sigil: ':', query: 'vv', start: found.start, end: found.end },
    composerSchema.nodes.emoticon.create({ url: 'mxc://example.org/vv', shortcode: 'vv' })
  );

  const doc = editor.doc();
  if (!doc) throw new Error('no doc');
  expect(serializeComposer(doc).body).toBe('hey :vv:');
});

test('committing a room mention replaces the whole query with spaces', () => {
  const onQuery = vi.fn<ComposerEditorOptions['onQuery']>();
  const editor = openWith({ onQuery });
  editor.setText('join #Sable Dev tomorrow');
  const target = view(editor);
  target.dispatch(target.state.tr.setSelection(TextSelection.create(target.state.doc, 16)));

  const found = onQuery.mock.lastCall?.[0];
  expect(found).toEqual({ sigil: '#', query: 'Sable Dev', start: 6, end: 16 });
  if (!found) throw new Error('no room query');
  editor.replaceQuery(
    found,
    composerSchema.nodes.mention.create({ userId: '#dev:example.org', name: '#Sable Dev' })
  );

  const doc = editor.doc();
  if (!doc) throw new Error('no doc');
  const message = serializeComposer(doc);
  expect(message.body).toBe('join #Sable Dev  tomorrow');
  expect(message.formatted).toContain('matrix:r/dev:example.org');
  expect(doc.nodeAt(6)?.type.name).toBe('mention');
});

test('unlinking a mention makes its Matrix ID literal for a bot command', () => {
  const editor = open();
  editor.setDoc(
    composerSchema.node('doc', null, [
      composerSchema.nodes.paragraph.create(null, [
        composerSchema.text('!ban test-room '),
        composerSchema.nodes.mention.create({
          userId: '@bob:example.org',
          name: 'Bob',
        }),
        composerSchema.text(' spam'),
      ]),
    ])
  );

  const remove = document.querySelector<HTMLButtonElement>('.composer-mention-remove');
  if (!remove) throw new Error('no mention unlink button');
  remove.click();

  const doc = editor.doc();
  if (!doc) throw new Error('no document after unlinking mention');
  expect(serializeComposer(doc)).toEqual({
    body: '!ban test-room @bob:example.org spam',
    formatted: null,
    mentions: { user_ids: [], room: false },
  });
});

describe('attachVia', () => {
  const roomMention = () =>
    composerSchema.nodes.mention.create({ userId: '!abc:example.org', name: '#Sable' });

  test('patches the servers into a room mention already inserted', () => {
    const editor = open();
    editor.insert(roomMention());

    editor.attachVia('!abc:example.org', ['sable.moe']);
    const doc = editor.doc();

    expect(doc && serializeComposer(doc).formatted).toBe(
      '<a href="matrix:roomid/abc:example.org?via=sable.moe">#Sable</a>'
    );
  });

  test('leaves the text the user typed while it resolved alone', () => {
    const editor = open();
    editor.insert(roomMention());
    editor.insert(composerSchema.text('later'));

    editor.attachVia('!abc:example.org', ['sable.moe']);
    const doc = editor.doc();

    expect(doc && serializeComposer(doc).body).toBe('#Sable later');
  });

  test('replaces only the placeholder server', () => {
    const editor = open();
    for (const server of ['own.example', 'chosen.example']) {
      editor.insert(
        composerSchema.nodes.mention.create({
          userId: '!abc:example.org',
          name: '#Sable',
          via: [server],
        })
      );
    }

    editor.attachVia('!abc:example.org', ['busy.example'], 'own.example');
    const doc = editor.doc();
    const formatted = doc && serializeComposer(doc).formatted;

    expect(formatted).toContain('via=busy.example');
    expect(formatted).toContain('via=chosen.example');
    expect(formatted).not.toContain('via=own.example');
  });
});

test('a mention-only document is not empty', () => {
  const editor = open();
  editor.insert(composerSchema.nodes.mention.create({ userId: '@me:example.org', name: 'Me' }));

  expect(editor.isEmpty()).toBe(false);
});

test('setLines keeps a blank line as a line the caret can reach', () => {
  const editor = open();
  editor.setLines('1\n\n2\r\n3');

  const doc = editor.doc();
  if (!doc) throw new Error('no document');
  expect(doc.childCount).toBe(1);
  expect(doc.firstChild?.childCount).toBe(6);
  expect(serializeComposer(doc).body).toBe('1\n\n2\n3');
});

describe('document replacement', () => {
  test('recovers text input whose DOM position is beyond the document', () => {
    const editor = open();
    editor.setText('short');
    const editorView = view(editor);

    const handled = editorView.someProp('handleTextInput', (handler) =>
      handler(editorView, 60, 60, 'x', () => editorView.state.tr)
    );

    expect(handled).toBe(true);
    expect(editor.doc()?.textContent).toBe('shortx');
  });

  test('ignores an out-of-range empty DOM input notification', () => {
    const editor = open();
    editor.setText('short');
    const editorView = view(editor);

    const handled = editorView.someProp('handleTextInput', (handler) =>
      handler(editorView, 2, 60, '', () => editorView.state.tr)
    );

    expect(handled).toBe(true);
    expect(editor.doc()?.textContent).toBe('short');
  });
});

test('typing $…$ in the rich composer inserts inline math, but prices stay text', () => {
  const sent = (text: string): string | null => {
    const editor = open();
    typeAfterBreak(editor, text);
    const doc = editor.doc();
    if (!doc) throw new Error('no document');
    return serializeComposer(doc).formatted;
  };

  expect(sent('so $x^2$ ok')).toBe('so <span data-mx-maths="x^2"><code>x^2</code></span> ok');
  expect(sent('costs $5 and $6')).toBeNull();
});

describe('history reset', () => {
  test('prevents Undo from restoring sent content', () => {
    const editor = open();
    editor.insert(composerSchema.text('sent'));
    editor.clear();
    editor.clearHistory();
    const editorView = view(editor);

    undo(editorView.state, editorView.dispatch, editorView);

    expect(editor.isEmpty()).toBe(true);
  });
});

describe('setHtml', () => {
  test('keeps underline and spoiler marks for an edit', () => {
    const editor = open();

    editor.setHtml('<p><u>loud</u> and <span data-mx-spoiler>quiet</span></p>');
    const doc = editor.doc();

    expect(doc && serializeComposer(doc).formatted).toBe(
      '<u>loud</u> and <span data-mx-spoiler="">quiet</span>'
    );
  });

  test('keeps a mention as a mention, not as a link', () => {
    const editor = open();

    editor.setHtml('<p>ask <a href="matrix:u/one:example.org">Member One</a></p>');
    const doc = editor.doc();

    expect(doc && serializeComposer(doc)).toEqual({
      body: 'ask Member One',
      formatted: 'ask <a href="matrix:u/one:example.org">Member One</a>',
      mentions: { user_ids: ['@one:example.org'], room: false },
    });
  });
});

function caretAfterMention(editorView: EditorView): void {
  const { doc } = editorView.state;
  editorView.dispatch(
    editorView.state.tr.setSelection(TextSelection.create(doc, doc.content.size - 2))
  );
}

function hasMention(editor: ComposerEditor): boolean {
  let found = false;
  editor.doc()?.descendants((node) => {
    if (node.type === composerSchema.nodes.mention) found = true;
  });
  return found;
}

describe('Android backspace fallback', () => {
  const androidUserAgent = 'Mozilla/5.0 (Linux; Android 14; Pixel 8)';

  test('updates state without blurring when the IME leaves the DOM untouched', () => {
    setUserAgent(androidUserAgent);
    vi.useFakeTimers();
    const editor = open();
    editor.setText('hi');
    const editorSurface = surface();
    editorSurface.focus();

    beforeInput(editorSurface, 'deleteContentBackward');
    vi.advanceTimersByTime(50);

    expect(editor.doc()?.textContent).toBe('h');
    expect(document.activeElement).toBe(editorSurface);
  });

  test('does not delete twice when the IME updates editor state first', () => {
    setUserAgent(androidUserAgent);
    vi.useFakeTimers();
    const editor = open();
    editor.setText('hi');
    const editorView = view(editor);

    beforeInput(surface(), 'deleteContentBackward');
    const { from } = editorView.state.selection;
    editorView.dispatch(editorView.state.tr.delete(from - 1, from));
    vi.advanceTimersByTime(50);

    expect(editor.doc()?.textContent).toBe('h');
  });

  test('deletes a mention instead of selecting it', () => {
    setUserAgent(androidUserAgent);
    const editor = open();
    editor.setText('hi ');
    editor.insert(composerSchema.nodes.mention.create({ userId: '@me:example.org', name: 'Me' }));
    const editorView = view(editor);
    caretAfterMention(editorView);

    const event = beforeInput(surface(), 'deleteContentBackward');

    expect(event.defaultPrevented).toBe(true);
    expect(hasMention(editor)).toBe(false);
    expect(editorView.state.selection).toBeInstanceOf(TextSelection);
  });

  test('deletes a mention the IME selects after an uncancelable backspace', () => {
    setUserAgent(androidUserAgent);
    const editor = open();
    editor.setText('hi ');
    editor.insert(composerSchema.nodes.mention.create({ userId: '@me:example.org', name: 'Me' }));
    const editorView = view(editor);
    caretAfterMention(editorView);
    const { from } = editorView.state.selection;

    beforeInput(surface(), 'deleteContentBackward', false);
    editorView.dispatch(
      editorView.state.tr.setSelection(NodeSelection.create(editorView.state.doc, from - 1))
    );

    expect(hasMention(editor)).toBe(false);
    expect(editorView.state.selection).toBeInstanceOf(TextSelection);
  });

  test('keeps the caret after a mention the IME selects once the space before it is gone', () => {
    setUserAgent(androidUserAgent);
    const editor = open();
    editor.setText('hi ');
    editor.insert(composerSchema.nodes.mention.create({ userId: '@me:example.org', name: 'Me' }));
    const editorView = view(editor);
    const { from } = editorView.state.selection;

    beforeInput(surface(), 'deleteContentBackward', false);
    editorView.dispatch(editorView.state.tr.delete(from - 1, from));
    editorView.dispatch(
      editorView.state.tr.setSelection(NodeSelection.create(editorView.state.doc, from - 2))
    );

    expect(hasMention(editor)).toBe(true);
    expect(editorView.state.selection).toBeInstanceOf(TextSelection);
    expect(editorView.state.selection.head).toBe(from - 1);
  });

  test('only swallows the first selection of a mention after a backspace', () => {
    setUserAgent(androidUserAgent);
    const editor = open();
    editor.setText('hi ');
    editor.insert(composerSchema.nodes.mention.create({ userId: '@me:example.org', name: 'Me' }));
    const editorView = view(editor);
    const { from } = editorView.state.selection;

    beforeInput(surface(), 'deleteContentBackward', false);
    editorView.dispatch(editorView.state.tr.delete(from - 1, from));
    const selectMention = () => {
      editorView.dispatch(
        editorView.state.tr.setSelection(NodeSelection.create(editorView.state.doc, from - 2))
      );
    };
    selectMention();
    selectMention();

    expect(hasMention(editor)).toBe(true);
    expect(editorView.state.selection).toBeInstanceOf(NodeSelection);
  });

  test('still selects a tapped mention', () => {
    setUserAgent(androidUserAgent);
    const editor = open();
    editor.setText('hi ');
    editor.insert(composerSchema.nodes.mention.create({ userId: '@me:example.org', name: 'Me' }));
    const editorView = view(editor);
    caretAfterMention(editorView);
    const { from } = editorView.state.selection;

    beforeInput(surface(), 'deleteContentBackward', false);
    editorView.dispatch(
      editorView.state.tr
        .setSelection(NodeSelection.create(editorView.state.doc, from - 1))
        .setMeta('pointer', true)
    );

    expect(hasMention(editor)).toBe(true);
    expect(editorView.state.selection).toBeInstanceOf(NodeSelection);
  });

  test('removes an empty code block before the IME can mutate its DOM', () => {
    setUserAgent(androidUserAgent);
    const editor = open();
    editor.setHtml('<pre></pre>');
    view(editor).dispatch(
      view(editor).state.tr.setSelection(TextSelection.create(view(editor).state.doc, 1))
    );

    const event = beforeInput(surface(), 'deleteContentBackward');

    expect(event.defaultPrevented).toBe(true);
    expect(editor.doc()?.firstChild?.type.name).toBe('paragraph');
  });
});

test.each([true, false])(
  'multi-line text committed by an IME keeps its line breaks (rich: %s)',
  (rich) => {
    preferences.richTextComposer = rich;
    const editor = open();
    const text = 'Wordle 1,924 4/6\n\n⬛🟨⬛⬛🟨\n⬛🟩⬛⬛⬛';

    const event = new Event('beforeinput', { bubbles: true, cancelable: true });
    Object.assign(event, { inputType: 'insertText', data: text });
    surface().dispatchEvent(event);

    const doc = editor.doc();
    if (!doc) throw new Error('no doc');
    expect(event.defaultPrevented).toBe(true);
    expect((rich ? serializeComposer(doc) : serializePlain(doc)).body).toBe(text);
  }
);

test('a lone newline committed by an IME is an Enter press', () => {
  const submit = vi.fn();
  const editor = openWith({ onSubmit: submit });
  editor.setText('hi');

  const event = new Event('beforeinput', { bubbles: true, cancelable: true });
  Object.assign(event, { inputType: 'insertText', data: '\n' });
  surface().dispatchEvent(event);

  expect(event.defaultPrevented).toBe(true);
  expect(submit).toHaveBeenCalledTimes(1);
  expect(editor.doc()?.textContent).toBe('hi');
});

test('a soft line break ends an autolink', () => {
  const editor = open();
  editor.setText('https://example.org');
  const target = view(editor);
  target.someProp('handleKeyDown', (handler) =>
    handler(target, new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true }))
  );
  typeAfterBreak(editor, 'next ');

  const marks: Record<string, string[]> = {};
  editor.doc()?.descendants((node) => {
    if (node.isText) marks[node.text ?? ''] = node.marks.map((mark) => mark.type.name);
  });

  expect(marks).toMatchObject({ 'https://example.org': ['link'], 'next ': [] });
});

describe('Android enter', () => {
  const androidUserAgent = 'Mozilla/5.0 (Linux; Android 14; Pixel 8)';

  test('submits on insertParagraph', () => {
    setUserAgent(androidUserAgent);
    const submit = vi.fn();
    const editor = openWith({ onSubmit: submit });
    editor.setText('hi');

    const event = beforeInput(surface(), 'insertParagraph');

    expect(submit).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
    expect(editor.doc()?.textContent).toBe('hi');
  });

  test('breaks the line on insertLineBreak, the Shift+Enter of a hardware keyboard', () => {
    setUserAgent(androidUserAgent);
    const submit = vi.fn();
    const editor = openWith({ onSubmit: submit });
    editor.setText('hi');

    const event = beforeInput(surface(), 'insertLineBreak');

    expect(submit).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(true);
    expect(editor.doc()?.firstChild?.lastChild?.type.name).toBe('hard_break');
  });
});

describe('mobile keyboard context', () => {
  const iosUserAgent = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)';
  const androidUserAgent = 'Mozilla/5.0 (Linux; Android 14; Pixel 8)';
  let frames: FrameRequestCallback[] = [];

  beforeEach(() => {
    frames = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    });
  });

  function nextFrame(): void {
    const pending = frames;
    frames = [];
    for (const callback of pending) callback(0);
  }

  function proxy(): HTMLTextAreaElement {
    const element = document.querySelector<HTMLTextAreaElement>('.keyboard-reset');
    if (!element) throw new Error('keyboard reset proxy not found');
    return element;
  }

  test.each([iosUserAgent, androidUserAgent])(
    'clearing a focused composer hands focus to another element for a frame on %s',
    (userAgent) => {
      setUserAgent(userAgent);
      const editor = open();
      editor.setText('hello');
      editor.focus();

      editor.clear();
      expect(document.activeElement).toBe(proxy());

      nextFrame();
      expect(document.activeElement).toBe(proxy());

      nextFrame();
      expect(document.activeElement).toBe(surface());
    }
  );

  test('keeps what was typed while focus was away', () => {
    setUserAgent(iosUserAgent);
    const editor = open();
    editor.setText('hello');
    editor.focus();

    editor.clear();
    proxy().value = 'h';
    nextFrame();
    nextFrame();

    expect(editor.text()).toBe('h');
    expect(proxy().value).toBe('');
  });
});

test('the active option is written straight onto the editor node', () => {
  const host = document.createElement('div');
  document.body.append(host);
  let activeId: string | null = null;
  const editor = new ComposerEditor({
    media: { cached: () => undefined, load: () => Promise.resolve('blob:x'), hold: () => () => {} },
    emotes: () => [],
    label: () => 'Send a message',
    listboxId: 'suggestions',
    activeOptionId: () => activeId,
    editable: () => true,
    onSubmit: () => {},
    onChange: () => {},
    onQuery: () => {},
    onNavigate: () => false,
    onFiles: vi.fn(),
    onLinkRequest: () => {},
    onSpoilerRequest: () => {},
    onSourceToggle: () => {},
  });
  dispose = editor.mount(host);
  const surface = host.querySelector('[contenteditable]');

  activeId = 'suggestions-2';
  editor.syncActiveOption();
  expect(surface?.getAttribute('aria-activedescendant')).toBe('suggestions-2');
  expect(surface?.getAttribute('aria-expanded')).toBe('true');

  activeId = null;
  editor.syncActiveOption();
  expect(surface?.getAttribute('aria-activedescendant')).toBeNull();
  expect(surface?.getAttribute('aria-expanded')).toBe('false');
});

test('a document set while unmounted is shown once the editor mounts again', () => {
  const editor = open();
  editor.setLines('first room');
  dispose?.();

  editor.clear();
  expect(editor.isEmpty()).toBe(true);
  editor.setLines('second room');
  dispose = editor.mount(document.body);

  expect(editor.text()).toBe('second room');
});

function press(
  editor: ComposerEditor,
  key: string,
  modifiers: boolean | { shift?: boolean; mod?: boolean } = false
): void {
  const { shift = false, mod = false } =
    typeof modifiers === 'boolean' ? { shift: modifiers } : modifiers;
  const event = new KeyboardEvent('keydown', {
    key,
    shiftKey: shift,
    ctrlKey: mod,
    bubbles: true,
    cancelable: true,
  });
  view(editor).someProp('handleKeyDown', (handler) => handler(view(editor), event));
}

function pressSurface(key: string, modifiers: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    ...modifiers,
  });
  surface().dispatchEvent(event);
  return event;
}

describe('block editing', () => {
  test('enter on the blank last line of a code block exits and takes the newline with it', () => {
    const editor = open();
    editor.setHtml('<pre>a\n</pre>');
    const block = view(editor).state.doc.firstChild;
    if (!block) throw new Error('code block not found');
    view(editor).dispatch(
      view(editor).state.tr.setSelection(
        TextSelection.create(view(editor).state.doc, block.nodeSize - 1)
      )
    );
    press(editor, 'Enter');

    expect(editor.doc()?.firstChild?.textContent).toBe('a');
    expect(view(editor).state.selection.$from.parent.type.name).toBe('paragraph');
    expect(surface().querySelector('pre code')?.textContent).toBe('a');
    expect(surface().querySelectorAll('pre br.ProseMirror-trailingBreak')).toHaveLength(0);
    expect(surface().querySelectorAll('p br.ProseMirror-trailingBreak')).toHaveLength(1);
  });

  test('enter in a freshly opened code block writes a newline instead of leaving it', () => {
    const editor = open();
    editor.setHtml('<pre></pre>');
    view(editor).dispatch(
      view(editor).state.tr.setSelection(TextSelection.create(view(editor).state.doc, 1))
    );
    press(editor, 'Enter');

    expect(view(editor).state.selection.$from.parent.type.name).toBe('code_block');
    expect(editor.doc()?.firstChild?.textContent).toBe('\n');
  });

  test('backspace on an empty code block removes the block', () => {
    const editor = open();
    editor.setHtml('<pre></pre>');
    view(editor).dispatch(
      view(editor).state.tr.setSelection(TextSelection.create(view(editor).state.doc, 1))
    );

    const event = pressSurface('Backspace');

    expect(event.defaultPrevented).toBe(true);
    expect(editor.doc()?.firstChild?.type.name).toBe('paragraph');
    expect(surface().querySelector('pre')).toBeNull();
  });

  test('enter after a fence opens the block it names', () => {
    const editor = open();
    editor.setText('```rust');
    view(editor).dispatch(
      view(editor).state.tr.setSelection(Selection.atEnd(view(editor).state.doc))
    );
    const event = pressSurface('Enter');

    const code = editor.doc()?.firstChild;
    expect(event.defaultPrevented).toBe(true);
    expect(code?.type.name).toBe('code_block');
    expect(code?.attrs.language).toBe('rust');
    expect(code?.textContent).toBe('');
    expect(surface().querySelector('pre')?.getAttribute('data-language')).toBe('rust');
    expect(surface().querySelector('pre code')?.textContent).toBe('');
  });

  test.each([false, true])('a closing fence exits the code block (shift: %s)', (shift) => {
    const editor = open();
    type(editor, '```rust');
    press(editor, 'Enter', shift);
    type(editor, 'let x = 1;');
    press(editor, 'Enter', shift);
    type(editor, '```');
    press(editor, 'Enter', shift);
    type(editor, 'after');

    expect(editor.doc()?.firstChild?.type.name).toBe('code_block');
    expect(editor.doc()?.firstChild?.textContent).toBe('let x = 1;');
    expect(editor.doc()?.lastChild?.type.name).toBe('paragraph');
    expect(editor.doc()?.lastChild?.textContent).toBe('after');
  });

  test('a fence inside a code line remains code', () => {
    const editor = open();
    type(editor, '```');
    press(editor, 'Enter');
    type(editor, 'const value = "```";');
    press(editor, 'Enter');
    expect(editor.doc()?.firstChild?.textContent).toBe('const value = "```";\n');
  });

  test('iOS handles code line breaks once', () => {
    setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)');
    const submit = vi.fn();
    const editor = openWith({ onSubmit: submit });
    const lineBreak = () => {
      view(editor).props.handleDOMEvents?.keydown?.(
        view(editor),
        new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true })
      );
      expect(beforeInput(surface(), 'insertLineBreak').defaultPrevented).toBe(true);
      press(editor, 'Enter');
    };
    type(editor, '```rust');
    lineBreak();
    expect(editor.doc()?.firstChild?.type.name).toBe('code_block');
    expect(editor.doc()?.firstChild?.textContent).toBe('');
    expect(submit).not.toHaveBeenCalled();

    type(editor, 'let x = 1;');
    lineBreak();
    expect(editor.doc()?.firstChild?.textContent).toBe('let x = 1;\n');
    type(editor, '```');
    lineBreak();
    type(editor, 'after');
    expect(editor.doc()?.firstChild?.textContent).toBe('let x = 1;');
    expect(editor.doc()?.lastChild?.textContent).toBe('after');
    expect(submit).not.toHaveBeenCalled();
  });

  test('an iOS fence entered without keydown does not consume the next Enter', () => {
    setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)');
    const submit = vi.fn();
    const editor = openWith({ onSubmit: submit });
    type(editor, '```');
    beforeInput(surface(), 'insertParagraph');
    type(editor, '```');
    beforeInput(surface(), 'insertParagraph');
    type(editor, 'after');
    press(editor, 'Enter');
    expect(submit).toHaveBeenCalledOnce();
  });

  test('Enter converts a horizontal rule', () => {
    const editor = open();
    type(editor, '---');
    expect(editor.doc()?.firstChild?.type.name).toBe('paragraph');
    press(editor, 'Enter');
    expect(editor.doc()?.firstChild?.type.name).toBe('horizontal_rule');
    type(editor, 'after');
    expect(editor.doc()?.lastChild?.textContent).toBe('after');
  });

  test('shift+arrow keys escape from any position on the first or last code line', () => {
    const editor = open();
    editor.setHtml('<pre>first\nlast</pre>');
    const editorView = view(editor);

    editorView.dispatch(
      editorView.state.tr.setSelection(TextSelection.create(editorView.state.doc, 3))
    );
    press(editor, 'ArrowUp', true);
    expect(editor.doc()?.firstChild?.type.name).toBe('paragraph');

    const code = editor.doc()?.child(1);
    if (!code) throw new Error('code block not found');
    editorView.dispatch(
      editorView.state.tr.setSelection(
        TextSelection.create(editorView.state.doc, code.nodeSize + 1)
      )
    );
    press(editor, 'ArrowDown', true);
    expect(editor.doc()?.lastChild?.type.name).toBe('paragraph');
  });

  test('mod+enter sends from inside a code block', () => {
    const submit = vi.fn();
    const editor = openWith({ onSubmit: submit });
    editor.setHtml('<pre>a</pre>');
    press(editor, 'Enter', { mod: true });

    expect(submit).toHaveBeenCalledTimes(1);
  });

  test('shift+arrow keys traverse into adjacent blocks without adding paragraphs', () => {
    const editor = open();
    editor.setHtml('<p>before</p><pre>code</pre><p>after</p>');
    const editorView = view(editor);
    let codePosition = -1;
    editorView.state.doc.descendants((node, position) => {
      if (node.type === composerSchema.nodes.code_block) codePosition = position;
    });
    if (codePosition < 0) throw new Error('code block not found');

    editorView.dispatch(
      editorView.state.tr.setSelection(TextSelection.create(editorView.state.doc, codePosition + 1))
    );
    press(editor, 'ArrowUp', true);
    expect(editor.doc()?.childCount).toBe(3);
    expect(editorView.state.selection.$from.parent.type.name).toBe('paragraph');

    const code = editor.doc()?.child(1);
    if (!code) throw new Error('code block not found');
    editorView.dispatch(
      editorView.state.tr.setSelection(
        TextSelection.create(editorView.state.doc, codePosition + code.nodeSize - 1)
      )
    );
    press(editor, 'ArrowDown', true);
    expect(editor.doc()?.childCount).toBe(3);
    expect(editorView.state.selection.$from.parent.type.name).toBe('paragraph');
  });

  test('a block that cannot be typed after gains a trailing paragraph', () => {
    const editor = open();
    editor.setHtml('<hr>');

    expect(editor.doc()?.childCount).toBe(2);
    expect(editor.doc()?.lastChild?.type.name).toBe('paragraph');
  });

  test('enter on an empty line inside a quote lifts out of it', () => {
    preferences.enterForNewline = 'newline';
    const editor = open();
    editor.setHtml('<blockquote><p>a</p><p></p></blockquote>');
    const quote = view(editor).state.doc.firstChild;
    if (!quote) throw new Error('blockquote not found');
    view(editor).dispatch(
      view(editor).state.tr.setSelection(
        TextSelection.create(view(editor).state.doc, quote.nodeSize - 2)
      )
    );
    press(editor, 'Enter');

    const doc = editor.doc();
    expect(doc?.child(0).type.name).toBe('blockquote');
    expect(doc?.child(0).childCount).toBe(1);
    expect(view(editor).state.selection.$from.depth).toBe(1);
  });
});

test.each(['send', 'newline'] as const)(
  'shift+enter breaks the line when enter is set to %s',
  (setting) => {
    preferences.enterForNewline = setting;
    const submit = vi.fn();
    const editor = openWith({ onSubmit: submit });
    editor.setText('hi');

    press(editor, 'Enter', true);

    expect(submit).not.toHaveBeenCalled();
    expect(editor.doc()?.firstChild?.lastChild?.type.name).toBe('hard_break');
  }
);

describe('link', () => {
  test('mod+shift+k asks for a link and mod+k is left to the global shortcut', () => {
    const onLinkRequest = vi.fn();
    const editor = openWith({ onLinkRequest });
    editor.setText('docs');

    press(editor, 'k', { mod: true });
    expect(onLinkRequest).not.toHaveBeenCalled();

    press(editor, 'k', { mod: true, shift: true });
    expect(onLinkRequest).toHaveBeenCalledOnce();
  });

  test('applyLink marks the current selection', () => {
    const editor = open();
    editor.setText('docs');
    view(editor).dispatch(
      view(editor).state.tr.setSelection(Selection.atStart(view(editor).state.doc))
    );
    view(editor).dispatch(
      view(editor).state.tr.setSelection(
        TextSelection.create(view(editor).state.doc, 1, view(editor).state.doc.content.size - 1)
      )
    );

    editor.applyLink('https://example.org');

    const doc = editor.doc();
    expect(doc && serializeComposer(doc).formatted).toBe('<a href="https://example.org">docs</a>');
  });

  test('applyLink inserts the href as text when there is no selection', () => {
    const editor = open();

    editor.applyLink('https://example.org');

    const doc = editor.doc();
    expect(doc && serializeComposer(doc).formatted).toBe(
      '<a href="https://example.org">https://example.org</a>'
    );
  });
});

describe('pasting', () => {
  function pasteRich(editor: ComposerEditor, text: string): void {
    const editorView = view(editor);
    const slice = editorView.someProp('clipboardTextParser', (parse) =>
      parse(text, editorView.state.selection.$from, false, editorView)
    );
    if (!slice) throw new Error('no clipboard parser');
    editorView.dispatch(editorView.state.tr.replaceSelection(slice));
  }

  test('markdown pasted as text arrives with its marks', () => {
    preferences.richTextComposer = true;
    const editor = open();
    pasteRich(editor, 'a **bold** word');

    const marks: string[] = [];
    editor.doc()?.descendants((node) => {
      if (node.text === 'bold') marks.push(...node.marks.map((mark) => mark.type.name));
    });
    expect(editor.doc()?.textContent).toBe('a bold word');
    expect(marks).toEqual(['strong']);
  });

  test('a plain paste keeps the characters it was given', () => {
    const editor = open();
    view(editor).pasteText('a **bold** word');

    expect(editor.doc()?.textContent).toBe('a **bold** word');
  });

  test('an address pasted over a selection links it instead of replacing it', () => {
    const editor = open();
    editor.setText('the docs');
    const editorView = view(editor);
    editorView.dispatch(editorView.state.tr.setSelection(Selection.atStart(editorView.state.doc)));
    editorView.dispatch(
      editorView.state.tr.setSelection(
        TextSelection.create(editorView.state.doc, 1, editorView.state.doc.content.size - 1)
      )
    );
    editorView.pasteText('https://example.org');

    expect(editor.doc()?.textContent).toBe('the docs');
    const hrefs: string[] = [];
    editor.doc()?.descendants((node) => {
      for (const mark of node.marks) {
        if (mark.type.name === 'link') hrefs.push(mark.attrs.href as string);
      }
    });
    expect(hrefs).toEqual(['https://example.org']);
  });

  test('an address pasted over a selection in the plain composer is written as markdown', () => {
    preferences.richTextComposer = false;
    const editor = open();
    type(editor, 'the docs');
    const editorView = view(editor);
    editorView.dispatch(
      editorView.state.tr.setSelection(TextSelection.create(editorView.state.doc, 5, 9))
    );
    editorView.pasteText('https://example.org');

    expect(editor.doc()?.textContent).toBe('the [docs](https://example.org)');
    preferences.richTextComposer = true;
  });
});

describe('the markdown source toggle', () => {
  test('swaps the document for its source and back', () => {
    preferences.richTextComposer = true;
    const editor = open();
    editor.setHtml('<p>a <strong>bold</strong> word</p>');

    expect(editor.toggleSource()).toBe(true);
    expect(editor.doc()?.textContent).toBe('a **bold** word');

    expect(editor.toggleSource()).toBe(false);
    const marks: string[] = [];
    editor.doc()?.descendants((node) => {
      if (node.text === 'bold') marks.push(...node.marks.map((mark) => mark.type.name));
    });
    expect(marks).toEqual(['strong']);
  });
});

describe('the markdown source toggle round trip', () => {
  test('a code block keeps its line breaks through source and back', () => {
    preferences.richTextComposer = true;
    const editor = open();
    editor.setHtml('<pre><code>const a = 1;\nconst b = 2;</code></pre>');

    editor.toggleSource();
    const source = editor.doc();
    if (!source) throw new Error('no doc');
    expect(serializePlain(source).body).toBe('```\nconst a = 1;\nconst b = 2;\n```');

    editor.toggleSource();
    const block = editor.doc()?.firstChild;
    expect(block?.type.name).toBe('code_block');
    expect(block?.textContent).toBe('const a = 1;\nconst b = 2;');
  });
});

describe('spoilers', () => {
  test('applying one from the toolbar asks for a reason first', () => {
    const onSpoilerRequest = vi.fn();
    const editor = openWith({ onSpoilerRequest });
    editor.setText('secret');
    editor.format('spoiler');

    expect(onSpoilerRequest).toHaveBeenCalledTimes(1);

    const editorView = view(editor);
    editorView.dispatch(
      editorView.state.tr.setSelection(
        TextSelection.create(editorView.state.doc, 1, editorView.state.doc.content.size - 1)
      )
    );
    editor.applySpoiler('ending');

    const doc = editor.doc();
    if (!doc) throw new Error('no doc');
    expect(serializeComposer(doc).formatted).toBe('<span data-mx-spoiler="ending">secret</span>');
  });
});

function type(editor: ComposerEditor, text: string): void {
  const editorView = view(editor);
  for (const char of text) {
    const { from, to } = editorView.state.selection;
    const handled = editorView.someProp('handleTextInput', (handler) =>
      handler(editorView, from, to, char, () => editorView.state.tr)
    );
    if (!handled) editorView.dispatch(editorView.state.tr.insertText(char, from, to));
  }
}

describe.each([false, true])('emoticon conversion (rich text: %s)', (rich) => {
  beforeEach(() => {
    preferences.richTextComposer = rich;
    preferences.emoticonToEmoji = true;
  });

  test('converts emoticons and generated variants while typing', () => {
    const editor = open();
    type(editor, 'hello <3 :) =] :-] XD ');

    expect(editor.doc()?.textContent).toBe('hello ❤️ 🙂 🙂 🙂 😆 ');
    const doc = editor.doc();
    if (!doc) throw new Error('no doc');
    expect((rich ? serializeComposer(doc) : serializePlain(doc)).body).toBe('hello ❤️ 🙂 🙂 🙂 😆');
  });

  test('converts a shortcode right after punctuation but not inside a word or after a colon', () => {
    const editor = open();
    type(editor, '+:x: (:joy:) a:x: 12:joy: ::x:');

    expect(editor.doc()?.textContent).toBe('+❌ (😂) a:x: 12:joy: ::x:');
  });

  test('Backspace restores the literal emoticon', () => {
    const editor = open();
    type(editor, '<3');
    press(editor, 'Backspace');

    expect(editor.doc()?.textContent).toBe('<3');
    type(editor, ' ');
    expect(editor.doc()?.textContent).toBe('<3 ');
  });

  test('leaves URLs, escaped emoticons and emoticons inside words alone', () => {
    const editor = open();
    const text = 'https://example.org/:) word<3 \\:D';
    type(editor, text);

    expect(editor.doc()?.textContent).toBe(text);
  });

  test('does not convert pasted text', () => {
    const editor = open();
    const data = new DataTransfer();
    data.setData('text/plain', 'hello <3 :)');
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: data });
    surface().dispatchEvent(event);

    expect(editor.doc()?.textContent).toBe('hello <3 :)');
  });
});

describe('emoticon conversion in code', () => {
  beforeEach(() => {
    preferences.richTextComposer = true;
    preferences.emoticonToEmoji = true;
  });

  test.each(['<p><code>code text</code></p>', '<pre>code text</pre>'])(
    'leaves rich text code literal: %s',
    (html) => {
      const editor = open();
      editor.setHtml(html);
      const target = view(editor);
      target.dispatch(target.state.tr.setSelection(TextSelection.create(target.state.doc, 6)));
      type(editor, ':)');

      expect(editor.doc()?.textContent).toBe('code :)text');
    }
  );

  test.each(['`code ', '``code ', '```js\n', '~~~\n'])(
    'leaves Markdown code literal after %j',
    (prefix) => {
      preferences.richTextComposer = false;
      const editor = open();
      type(editor, `${prefix}:)`);

      expect(editor.doc()?.textContent).toBe(`${prefix}:)`);
    }
  );

  test('converts outside a closed Markdown code span', () => {
    preferences.richTextComposer = false;
    const editor = open();
    type(editor, '`:)` :)');

    expect(editor.doc()?.textContent).toBe('`:)` 🙂');
  });
});

describe('block markup on a soft line', () => {
  test('enter after a fence typed below a soft break opens a block instead of sending', () => {
    let sent = 0;
    const editor = openWith({ onSubmit: () => (sent += 1) });
    type(editor, 'look:');
    press(editor, 'Enter', true);
    type(editor, '```rust');
    press(editor, 'Enter');

    expect(sent).toBe(0);
    const doc = editor.doc();
    expect(doc?.childCount).toBe(2);
    expect(doc?.firstChild?.textContent).toBe('look:');
    expect(doc?.child(1).type.name).toBe('code_block');
    expect(doc?.child(1).attrs.language).toBe('rust');
  });

  test('a bullet marker typed below a soft break opens a list', () => {
    const editor = open();
    type(editor, 'list:');
    press(editor, 'Enter', true);
    type(editor, '- one');

    const doc = editor.doc();
    expect(doc && serializeComposer(doc).formatted).toBe('<p>list:</p><ul><li>one</li></ul>');
  });

  test('a marker after a mention rather than a soft break is left alone', () => {
    const editor = open();
    editor.insert(composerSchema.nodes.mention.create({ userId: '@a:example.org', name: 'A' }));
    type(editor, '- x');

    expect(editor.doc()?.childCount).toBe(1);
    expect(editor.doc()?.firstChild?.type.name).toBe('paragraph');
  });
});

describe('enter inside a list', () => {
  test('starts a new item rather than sending', () => {
    let sent = 0;
    const editor = openWith({ onSubmit: () => (sent += 1) });
    type(editor, '- one');
    press(editor, 'Enter');
    type(editor, 'two');

    expect(sent).toBe(0);
    const doc = editor.doc();
    expect(doc && serializeComposer(doc).formatted).toBe('<ul><li>one</li><li>two</li></ul>');
  });

  test('on an empty item leaves the list, and the next enter sends', () => {
    let sent = 0;
    const editor = openWith({ onSubmit: () => (sent += 1) });
    type(editor, '- one');
    press(editor, 'Enter');
    press(editor, 'Enter');
    expect(sent).toBe(0);
    expect(editor.doc()?.lastChild?.type.name).toBe('paragraph');

    press(editor, 'Enter');
    expect(sent).toBe(1);
  });
});

test('selecting quote text toggles a quote past its trailing paragraph', () => {
  const editor = open();
  editor.setText('one\ntwo');
  const target = view(editor);
  target.dispatch(target.state.tr.setSelection(new AllSelection(target.state.doc)));
  editor.format('blockquote');
  target.dispatch(
    target.state.tr.setSelection(
      TextSelection.create(target.state.doc, 2, target.state.doc.content.size - 1)
    )
  );

  editor.format('blockquote');

  expect(target.state.doc.toString()).toBe('doc(paragraph("one", hard_break, "two"), paragraph)');
});

describe('rich formatting shortcuts', () => {
  test('bold applies a rich text mark', () => {
    const editor = open();
    editor.setText('hello');
    const target = view(editor);
    target.dispatch(target.state.tr.setSelection(new AllSelection(target.state.doc)));

    press(editor, 'b', { mod: true });

    expect(surface().querySelector('strong')?.textContent).toBe('hello');
  });
});

test('markdown bold shortcut inserts Markdown syntax', () => {
  preferences.richTextComposer = false;
  const editor = open();
  editor.setText('hello');
  const target = view(editor);
  target.dispatch(target.state.tr.setSelection(new AllSelection(target.state.doc)));

  press(editor, 'b', { mod: true });

  expect(editor.text()).toBe('**hello**');
  expect(surface().querySelector('strong')).toBeNull();
});

test('markdown spoiler shortcut inserts syntax without requesting a reason', () => {
  preferences.richTextComposer = false;
  const onSpoilerRequest = vi.fn();
  const editor = openWith({ onSpoilerRequest });
  editor.setText('secret');
  const target = view(editor);
  target.dispatch(target.state.tr.setSelection(new AllSelection(target.state.doc)));

  press(editor, 'l', { mod: true });

  expect(editor.text()).toBe('||secret||');
  expect(onSpoilerRequest).not.toHaveBeenCalled();
});

describe('markdown source mode', () => {
  test('leaves typed markdown as text', () => {
    const editor = open();
    editor.setText('hi');
    editor.toggleSource();
    type(editor, ' **bold** and `code`');

    expect(editor.doc()?.firstChild?.childCount).toBe(1);
    expect(editor.doc()?.textContent).toBe('hi **bold** and `code`');

    editor.toggleSource();
    const doc = editor.doc();
    expect(doc && serializeComposer(doc).formatted).toBe(
      'hi <strong>bold</strong> and <code>code</code>'
    );
  });

  test('keeps its undo history across the toggle', () => {
    const editor = open();
    editor.setText('one');
    editor.toggleSource();
    const editorView = view(editor);
    undo(editorView.state, editorView.dispatch, editorView);

    expect(editor.doc()?.textContent).toBe('');
  });
});

describe('a typed space after a committed pill', () => {
  test('is swallowed, since the commit already wrote one', () => {
    const editor = open();
    editor.insert(composerSchema.nodes.mention.create({ userId: '@a:example.org', name: 'A' }));
    type(editor, ' x');

    const doc = editor.doc();
    expect(doc && serializeComposer(doc).body).toBe('A x');
  });
});

describe('soft breaks leave a heading and a quote', () => {
  test('shift+enter in a collapsible section title moves to its body', () => {
    preferences.richTextComposer = true;
    const editor = open();
    editor.format('details');
    type(editor, 'Title');
    press(editor, 'Enter', true);
    type(editor, 'hidden');

    const doc = editor.doc();
    expect(doc && serializeComposer(doc).formatted).toBe(
      '<details><summary>Title</summary><p>hidden</p></details>'
    );
  });
});

describe('markers on a soft line inside a container', () => {
  test('a quote marker continues the quote instead of nesting one', () => {
    const editor = open();
    type(editor, '> a');
    press(editor, 'Enter', true);
    type(editor, '> b');

    const doc = editor.doc();
    expect(doc && serializeComposer(doc).formatted).toBe(
      '<blockquote><p>a</p><p>b</p></blockquote>'
    );
  });

  test('a bullet marker makes a sibling item instead of a sublist', () => {
    const editor = open();
    type(editor, '- a');
    press(editor, 'Enter', true);
    type(editor, '- b');

    const doc = editor.doc();
    expect(doc && serializeComposer(doc).formatted).toBe('<ul><li>a</li><li>b</li></ul>');
  });
});

test('backspace removes a mention rather than selecting it', () => {
  const editor = open();
  editor.setText('hi ');
  editor.insert(composerSchema.nodes.mention.create({ userId: '@me:example.org', name: 'Me' }));

  caretAfterMention(view(editor));
  press(editor, 'Backspace');

  expect(hasMention(editor)).toBe(false);
  expect(view(editor).state.selection).toBeInstanceOf(TextSelection);
});

describe('backspace undoes a block rule even when the block ends the document', () => {
  test.each(['- ', '# ', '> '])('%j comes back as text', (marker) => {
    const editor = open();
    type(editor, marker);
    press(editor, 'Backspace');

    expect(editor.doc()?.firstChild?.type.name).toBe('paragraph');
    expect(editor.doc()?.textContent).toBe(marker);
  });
});

describe('arrow keys at the edge of the document', () => {
  function caretAt(editor: ComposerEditor, where: 'start' | 'end' | number): void {
    const editorView = view(editor);
    const { doc } = editorView.state;
    const selection =
      where === 'start'
        ? Selection.atStart(doc)
        : where === 'end'
          ? Selection.atEnd(doc)
          : TextSelection.create(doc, where);
    editorView.dispatch(editorView.state.tr.setSelection(selection));
  }

  function onLineEdge(editor: ComposerEditor, value: boolean): void {
    vi.spyOn(view(editor), 'endOfTextblock').mockReturnValue(value);
  }

  test('left at the very start is claimed so the webview cannot move focus away', () => {
    const editor = open();
    editor.setText('ab');
    caretAt(editor, 'start');

    expect(pressSurface('ArrowLeft').defaultPrevented).toBe(true);
    expect(pressSurface('ArrowRight').defaultPrevented).toBe(false);
  });

  test('right at the very end leaves inline code', () => {
    const editor = open();
    editor.setText('ab');
    const editorView = view(editor);
    editorView.dispatch(editorView.state.tr.addMark(1, 3, composerSchema.marks.code.create()));
    caretAt(editor, 'end');

    expect(pressSurface('ArrowRight').defaultPrevented).toBe(true);
    editorView.dispatch(editorView.state.tr.insertText('c'));
    expect(editorView.state.doc.nodeAt(3)?.marks).toEqual([]);
  });

  test('left and right in the middle of the text are left to the browser', () => {
    const editor = open();
    editor.setText('abc');
    caretAt(editor, 2);

    expect(pressSurface('ArrowLeft').defaultPrevented).toBe(false);
    expect(pressSurface('ArrowRight').defaultPrevented).toBe(false);
  });

  test('left on a selection that touches the start collapses it there', () => {
    const editor = open();
    editor.setText('ab');
    const editorView = view(editor);
    editorView.dispatch(
      editorView.state.tr.setSelection(TextSelection.create(editorView.state.doc, 1, 2))
    );

    expect(pressSurface('ArrowRight').defaultPrevented).toBe(false);
    expect(pressSurface('ArrowLeft').defaultPrevented).toBe(true);
    expect(editorView.state.selection.empty).toBe(true);
    expect(editorView.state.selection.from).toBe(1);
  });

  test('shift-selecting is claimed only once the head reaches the edge', () => {
    const editor = open();
    editor.setText('ab');
    const editorView = view(editor);
    const { doc } = editorView.state;

    editorView.dispatch(editorView.state.tr.setSelection(TextSelection.create(doc, 1, 2)));
    expect(pressSurface('ArrowLeft', { shiftKey: true }).defaultPrevented).toBe(false);

    editorView.dispatch(editorView.state.tr.setSelection(TextSelection.create(doc, 2, 1)));
    expect(pressSurface('ArrowLeft', { shiftKey: true }).defaultPrevented).toBe(true);
    expect(editorView.state.selection.anchor).toBe(2);
  });

  test('the edge is claimed while an IME composition is open', () => {
    const editor = open();
    editor.setText('ab');
    caretAt(editor, 'end');
    surface().dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));

    expect(view(editor).composing).toBe(true);
    expect(pressSurface('ArrowRight').defaultPrevented).toBe(true);
  });

  test('a node selected at the edge is claimed and collapses beside it', () => {
    const editor = open();
    editor.setText('');
    editor.insert(composerSchema.nodes.mention.create({ userId: '@a:x', name: 'A' }));
    const editorView = view(editor);
    const { doc } = editorView.state;

    editorView.dispatch(editorView.state.tr.setSelection(NodeSelection.create(doc, 1)));
    expect(pressSurface('ArrowLeft').defaultPrevented).toBe(true);
    expect(editorView.state.selection).toBeInstanceOf(TextSelection);
    expect(editorView.state.selection.from).toBe(1);
  });

  test('up on the first line moves the caret to the start', () => {
    const editor = open();
    editor.setText('one');
    caretAt(editor, 3);
    onLineEdge(editor, true);

    pressSurface('ArrowUp');
    expect(view(editor).state.selection.from).toBe(1);
  });

  test('down on the last line moves the caret to the end', () => {
    const editor = open();
    editor.setText('one\n\ntwo');
    caretAt(editor, 7);
    onLineEdge(editor, true);

    pressSurface('ArrowDown');
    expect(view(editor).state.selection.from).toBe(Selection.atEnd(view(editor).state.doc).from);
  });

  test('up on a wrapped line below the first is left to the browser', () => {
    const editor = open();
    editor.setText('one');
    caretAt(editor, 'end');
    onLineEdge(editor, false);

    expect(pressSurface('ArrowUp').defaultPrevented).toBe(false);
  });

  test('the suggestion panel still gets the arrows first', () => {
    const keys: string[] = [];
    const editor = openWith({
      onNavigate: (key) => {
        keys.push(key);
        return true;
      },
    });
    editor.setText('@no');
    caretAt(editor, 'end');
    onLineEdge(editor, false);

    expect(pressSurface('ArrowUp').defaultPrevented).toBe(true);
    expect(pressSurface('ArrowDown').defaultPrevented).toBe(true);
    expect(keys).toEqual(['ArrowUp', 'ArrowDown']);
  });
});

describe('the editor api the composer component drives', () => {
  test('copying formatted text puts markdown on the clipboard', () => {
    const editor = open();
    editor.setHtml('<p>a <strong>bold</strong> <a href="https://x.y">link</a></p>');
    const editorView = view(editor);
    editorView.dispatch(
      editorView.state.tr.setSelection(
        TextSelection.create(editorView.state.doc, 1, editorView.state.doc.content.size - 1)
      )
    );
    const { text } = editorView.serializeForClipboard(editorView.state.selection.content());

    expect(text).toBe('a **bold** [link](https://x.y)');
  });

  test('dropped files are handed to the caller instead of being inserted', () => {
    const onFiles = vi.fn();
    const editor = openWith({ onFiles });
    const file = new File(['x'], 'x.png', { type: 'image/png' });
    const event = {
      dataTransfer: { files: [file], items: [], getData: () => '' },
    } as unknown as DragEvent;
    const handled = view(editor).someProp('handleDrop', (handler) =>
      handler(view(editor), event, Slice.empty, false)
    );

    expect(handled).toBe(true);
    expect(onFiles).toHaveBeenCalledWith([file]);
  });

  test('a pasted blob image is fetched back into a file for the caller', async () => {
    vi.stubGlobal('fetch', () =>
      Promise.resolve(new Response(new Blob(['x'], { type: 'image/png' })))
    );
    const onFiles = vi.fn();
    const editor = openWith({ onFiles });
    const slice = new Slice(
      Fragment.from(composerSchema.nodes.image.create({ src: 'blob:tauri://localhost/abc' })),
      0,
      0
    );
    const event = { clipboardData: { files: [], items: [] } } as unknown as ClipboardEvent;
    const handled = view(editor).someProp('handlePaste', (handler) =>
      handler(view(editor), event, slice)
    );

    expect(handled).toBe(true);
    await vi.waitFor(() => {
      expect(onFiles).toHaveBeenCalledOnce();
    });
    expect((onFiles.mock.calls[0] as [File[]])[0][0]?.name).toBe('pasted-image.png');
    expect(editor.isEmpty()).toBe(true);
    vi.unstubAllGlobals();
  });

  test('a rebuild for a preference change keeps the document and the caret', () => {
    const editor = open();
    editor.setText('keep');
    preferences.richTextComposer = false;
    editor.reconfigure();

    expect(editor.doc()?.textContent).toBe('keep');
    expect(view(editor).state.selection.from).toBe(5);
    type(editor, ' **x**');
    expect(editor.doc()?.textContent).toBe('keep **x**');
  });
});

describe('Enter for a newline', () => {
  function typeLines(editor: ComposerEditor, lines: string[]): void {
    for (const [index, line] of lines.entries()) {
      if (index > 0) press(editor, 'Enter');
      type(editor, line);
    }
  }

  test('breaks the line instead of starting a paragraph', () => {
    preferences.richTextComposer = false;
    preferences.enterForNewline = 'newline';
    const editor = open();
    typeLines(editor, ['a', 'b']);

    const doc = editor.doc();
    if (!doc) throw new Error('no doc');
    expect(serializePlain(doc).body).toBe('a\nb');
  });

  test('keeps a typed fence as markdown, with its lines single-spaced', () => {
    preferences.richTextComposer = false;
    preferences.enterForNewline = 'newline';
    const editor = open();
    typeLines(editor, ['```', 'a', 'b', '```']);

    const doc = editor.doc();
    if (!doc) throw new Error('no doc');
    const message = serializePlain(doc);
    expect(message.body).toBe('```\na\nb\n```');
    expect(message.formatted).toBe('<pre><code>a\nb</code></pre>');
  });
});

describe('formatting in the plain composer writes markdown', () => {
  function plainEditor(text: string): ComposerEditor {
    preferences.richTextComposer = false;
    const editor = open();
    type(editor, text);
    return editor;
  }

  function select(editor: ComposerEditor, from: number, to: number): void {
    const editorView = view(editor);
    editorView.dispatch(
      editorView.state.tr.setSelection(TextSelection.create(editorView.state.doc, from, to))
    );
  }

  function body(editor: ComposerEditor): string {
    const doc = editor.doc();
    if (!doc) throw new Error('no doc');
    return serializePlain(doc).body;
  }

  test('bold wraps the selection, and a second press unwraps it', () => {
    const editor = plainEditor('say hi');
    select(editor, 5, 7);
    editor.format('strong');
    expect(body(editor)).toBe('say **hi**');

    editor.format('strong');
    expect(body(editor)).toBe('say hi');
  });

  test('italic over bold text adds its own marker instead of eating one of bold', () => {
    const editor = plainEditor('**hi**');
    select(editor, 3, 5);
    editor.format('em');
    expect(body(editor)).toBe('***hi***');
  });

  test('a list prefixes every selected line', () => {
    const editor = plainEditor('one');
    press(editor, 'Enter', true);
    type(editor, 'two');
    select(editor, 1, view(editor).state.doc.content.size - 1);
    editor.format('bullet_list');
    expect(body(editor)).toBe('- one\n- two');
  });

  test('a code block fences the selection on its own lines', () => {
    const editor = plainEditor('x = 1');
    select(editor, 1, 6);
    editor.format('code_block');
    expect(body(editor)).toBe('```\nx = 1\n```');
  });
});

describe('code indentation in the composer', () => {
  function paste(text: string, html?: string): void {
    const data = new DataTransfer();
    data.setData('text/plain', text);
    if (html) data.setData('text/html', html);
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: data });
    surface().dispatchEvent(event);
  }

  test('a paste from an editor keeps its indentation and its line spacing in plain mode', () => {
    preferences.richTextComposer = false;
    const editor = open();
    type(editor, '```');
    press(editor, 'Enter', true);
    paste(
      'fn main() {\n    let x = 1;\n}',
      '<div><div><span>fn main() {</span></div><div><span>    let x = 1;</span></div><div><span>}</span></div></div>'
    );
    press(editor, 'Enter', true);
    type(editor, '```');

    const doc = editor.doc();
    if (!doc) throw new Error('no doc');
    expect(serializePlain(doc).body).toBe('```\nfn main() {\n    let x = 1;\n}\n```');
  });

  test.each([
    ['one div per line', '<div>a</div><div>b</div>', 'a\nb'],
    [
      'an editor',
      '<div style="white-space: pre;"><div><span>a</span></div><div><span>b</span></div></div>',
      'a\nb',
    ],
    ['an empty div between lines', '<div>a</div><div><br></div><div>b</div>', 'a\n\nb'],
    ['a line ending in a break', '<div>a<br></div><div>b</div>', 'a\nb'],
    ['one paragraph per line', '<p>a</p><p>b</p>', 'a\n\nb'],
  ])('a paste of %s breaks the line in the rich composer', (_, html, body) => {
    preferences.richTextComposer = true;
    const editor = open();
    paste(body, html);

    const doc = editor.doc();
    if (!doc) throw new Error('no doc');
    expect(serializeComposer(doc).body).toBe(body);
  });

  test('a paste from an editor into a code block keeps its lines in the rich composer', () => {
    preferences.richTextComposer = true;
    preferences.enterForNewline = 'newline';
    const editor = open();
    type(editor, '```');
    press(editor, 'Enter');
    paste(
      'fn main() {\n    let x = 1;\n}',
      '<div><div><span>fn main() {</span></div><div><span>    let x = 1;</span></div><div><span>}</span></div></div>'
    );

    expect(editor.doc()?.firstChild?.textContent).toBe('fn main() {\n    let x = 1;\n}');
  });

  test('Tab indents inside a code block', () => {
    preferences.richTextComposer = true;
    preferences.enterForNewline = 'newline';
    const editor = open();
    type(editor, '```');
    press(editor, 'Enter');
    press(editor, 'Tab');
    type(editor, 'x');

    expect(editor.doc()?.firstChild?.textContent).toBe('    x');
  });

  test('Tab indents inside an open fence in plain mode, and nowhere else', () => {
    preferences.richTextComposer = false;
    const editor = open();
    press(editor, 'Tab');
    type(editor, '```');
    press(editor, 'Enter', true);
    press(editor, 'Tab');
    type(editor, 'x');

    const doc = editor.doc();
    if (!doc) throw new Error('no doc');
    expect(serializePlain(doc).body).toBe('```\n    x');
  });
});

describe('text and highlight colours', () => {
  function selectAll(editor: ComposerEditor): void {
    const editorView = view(editor);
    const size = editorView.state.doc.content.size;
    editorView.dispatch(
      editorView.state.tr.setSelection(TextSelection.create(editorView.state.doc, 1, size - 1))
    );
  }

  function message(editor: ComposerEditor) {
    const doc = editor.doc();
    if (!doc) throw new Error('no doc');
    return serializeComposer(doc);
  }

  test('colours the selection and sends it as MFM with the Matrix attributes', () => {
    preferences.richTextComposer = true;
    const editor = open();
    type(editor, 'hi');
    selectAll(editor);
    editor.applyColor('fg', '#ff0000');
    editor.applyColor('bg', '#000000');

    expect(message(editor).body).toBe('$[fg.color=ff0000 $[bg.color=000000 hi]]');
    expect(message(editor).formatted).toContain('data-mx-color="#ff0000"');
    expect(message(editor).formatted).toContain('data-mx-bg-color="#000000"');
  });
});

describe('a pasted user id becomes a mention', () => {
  function paste(text: string): void {
    const data = new DataTransfer();
    data.setData('text/plain', text);
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: data });
    surface().dispatchEvent(event);
  }

  function mentions(editor: ComposerEditor): { userId: string; name: string }[] {
    const found: { userId: string; name: string }[] = [];
    editor.doc()?.descendants((node) => {
      if (node.type.name === 'mention') {
        found.push({ userId: node.attrs.userId as string, name: node.attrs.name as string });
      }
    });
    return found;
  }

  test.each([
    [true, 'link.sable.moe'],
    [false, 'link.sable.moe'],
    [true, 'matrix.to'],
    [false, 'matrix.to'],
  ])('in the composer with rich text %s and host %s', (rich, host) => {
    preferences.richTextComposer = rich;
    const editor = openWith({
      mentionName: (userId) => (userId === '@ana:example.org' ? 'Ana' : null),
    });
    paste(`ping @ana:example.org and https://${host}/#/@bob:example.org please`);

    expect(mentions(editor)).toEqual([
      { userId: '@ana:example.org', name: '@Ana' },
      { userId: '@bob:example.org', name: '@bob:example.org' },
    ]);
    preferences.richTextComposer = true;
  });

  test('not inside a fence in the plain composer', () => {
    preferences.richTextComposer = false;
    const editor = open();
    type(editor, '```');
    press(editor, 'Enter', true);
    paste('@ana:example.org');

    expect(mentions(editor)).toEqual([]);
    preferences.richTextComposer = true;
  });

  test('not an address that only looks like one', () => {
    preferences.richTextComposer = true;
    const editor = open();
    paste('mail me at ana@example.org or see `@ana:example.org`');

    expect(mentions(editor)).toEqual([]);
  });
});

test('a length-limited editor rejects typing past the limit and still allows deletion', () => {
  const editor = openWith({ maxLength: 5 });
  typeAfterBreak(editor, 'hello');
  typeAfterBreak(editor, '!');
  expect(editor.text()).toBe('hello');
  view(editor).dispatch(view(editor).state.tr.delete(5, 6));
  typeAfterBreak(editor, '!');
  expect(editor.text()).toBe('hell!');
});

test('an existing bio over the limit can still be loaded and shortened', () => {
  const editor = openWith({ maxLength: 5 });
  editor.setText('existing biography');
  expect(editor.text()).toBe('existing biography');
  typeAfterBreak(editor, '!');
  expect(editor.text()).toBe('existing biography');
  view(editor).dispatch(view(editor).state.tr.delete(1, 10));
  expect(editor.text()).toBe('biography');
});
