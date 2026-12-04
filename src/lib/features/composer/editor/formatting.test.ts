// @vitest-environment happy-dom

import { history, undo } from 'prosemirror-history';
import { inputRules, undoInputRule } from 'prosemirror-inputrules';
import { AllSelection, EditorState, Selection, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, test } from 'vitest';

import { autolinks } from './autolinks';
import { activeMarks, formatCommands, formattingInputRules } from './formatting';
import { markdownFormatCommands } from './markdown-format';
import { composerSchema, parseMatrixHtml } from './schema';
import { serializeComposer } from './serialize';

let view: EditorView | undefined;

afterEach(() => {
  view?.destroy();
  view = undefined;
  document.body.replaceChildren();
});

function type(text: string): void {
  for (const char of text) {
    const editor = view;
    if (!editor) throw new Error('no editor');
    const { from, to } = editor.state.selection;
    const handled = editor.someProp('handleTextInput', (handler) =>
      handler(editor, from, to, char, () => editor.state.tr)
    );
    if (!handled) editor.dispatch(editor.state.tr.insertText(char, from, to));
  }
}

function open(): EditorView {
  const host = document.createElement('div');
  document.body.append(host);
  view = new EditorView(host, {
    state: EditorState.create({
      schema: composerSchema,
      plugins: [history(), inputRules({ rules: formattingInputRules }), autolinks()],
    }),
  });
  return view;
}

function marksOn(word: string): string[] {
  const editor = view;
  if (!editor) throw new Error('no editor');
  const names: string[] = [];
  editor.state.doc.descendants((node) => {
    if (node.isText && node.text === word) names.push(...node.marks.map((mark) => mark.type.name));
  });
  return names;
}

test('emphasis mid-sentence keeps the character before the marker', () => {
  open();
  type('I really *love* this');

  expect(view?.state.doc.textContent).toBe('I really love this');
  expect(marksOn('love')).toEqual(['em']);
});

test('bold does not lose its leading space either', () => {
  open();
  type('say **hi** now');

  expect(view?.state.doc.textContent).toBe('say hi now');
  expect(marksOn('hi')).toEqual(['strong']);
});

test('strike and code round trip mid-sentence', () => {
  open();
  type('a ~~b~~ and `c` end');

  expect(view?.state.doc.textContent).toBe('a b and c end');
  expect(marksOn('b')).toEqual(['strike']);
  expect(marksOn('c')).toEqual(['code']);
});

test('a spoiler typed between double bars becomes the spoiler mark', () => {
  open();
  type('the ||butler|| did it');

  expect(view?.state.doc.textContent).toBe('the butler did it');
  expect(marksOn('butler')).toEqual(['spoiler']);
});

test.each([
  ['code', 'spoiler'],
  ['spoiler', 'code'],
] as const)('applying %s then %s keeps inline code hidden', (first, second) => {
  const editor = open();
  type('secret');
  editor.dispatch(editor.state.tr.setSelection(new AllSelection(editor.state.doc)));
  formatCommands[first](editor.state, editor.dispatch);
  formatCommands[second](editor.state, editor.dispatch);

  expect(marksOn('secret')).toEqual(['spoiler', 'code']);
  expect(serializeComposer(editor.state.doc).body).not.toContain('secret');
});

test('typing inline code inside a spoiler keeps the whole spoiler hidden', () => {
  const editor = open();
  type('||before `secret` after||');

  expect(marksOn('secret')).toEqual(['spoiler', 'code']);
  expect(serializeComposer(editor.state.doc).body).not.toContain('secret');
  expect(serializeComposer(editor.state.doc).body).not.toContain('after');
});

test('double bars around spaces stay literal', () => {
  open();
  type('a || b || c');

  expect(view?.state.doc.textContent).toBe('a || b || c');
});

test('a heading marker at the line start becomes a heading', () => {
  open();
  type('## Title');

  expect(view?.state.doc.firstChild?.type.name).toBe('heading');
  expect(view?.state.doc.firstChild?.attrs.level).toBe(2);
  expect(view?.state.doc.textContent).toBe('Title');
});

test('a subtext marker at the line start becomes subtext', () => {
  open();
  type('-# small print');

  expect(view?.state.doc.firstChild?.type.name).toBe('subtext');
  expect(view?.state.doc.textContent).toBe('small print');
});

test('a bullet marker opens a list', () => {
  open();
  type('- item');

  expect(view?.state.doc.firstChild?.type.name).toBe('bullet_list');
  expect(view?.state.doc.textContent).toBe('item');
});

test('an underscore inside a word does not become emphasis', () => {
  open();
  type('call snake_case_name now');

  expect(view?.state.doc.textContent).toBe('call snake_case_name now');
  expect(marksOn('call snake_case_name now')).toEqual([]);
});

test('an underscore around a word still becomes emphasis', () => {
  open();
  type('say _hi_ now');

  expect(view?.state.doc.textContent).toBe('say hi now');
  expect(marksOn('hi')).toEqual(['em']);
});

test('a bold marker typed inside a code span stays literal', () => {
  const editor = open();
  const code = composerSchema.text('ab', [composerSchema.marks.code.create()]);
  const tr = editor.state.tr.replaceWith(
    0,
    editor.state.doc.content.size,
    composerSchema.node('paragraph', null, code)
  );
  editor.dispatch(tr.setSelection(TextSelection.create(tr.doc, 2)));
  type('**b**');

  expect(view?.state.doc.textContent).toBe('a**b**b');
  expect(marksOn('a**b**b')).toEqual(['code']);
});

test('a mark rule keeps the marks the range already carried', () => {
  open();
  type('**a ~~b~~ c**');

  expect(view?.state.doc.textContent).toBe('a b c');
  expect(marksOn('b').sort()).toEqual(['strike', 'strong']);
});

function selectAll(): void {
  const editor = view;
  if (!editor) throw new Error('no editor');
  const end = editor.state.doc.content.size;
  editor.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 1, end - 1)));
}

test('the underline command marks the selection', () => {
  const editor = open();
  type('hello');
  selectAll();
  formatCommands.underline(editor.state, editor.dispatch.bind(editor), editor);

  expect(marksOn('hello')).toEqual(['underline']);
  expect(activeMarks(editor.state)).toContain('underline');
});

test('the spoiler command marks the selection', () => {
  const editor = open();
  type('secret');
  selectAll();
  formatCommands.spoiler(editor.state, editor.dispatch.bind(editor), editor);

  expect(marksOn('secret')).toEqual(['spoiler']);
  expect(activeMarks(editor.state)).toContain('spoiler');
});

test('a heading command sets the level and toggles back to a paragraph', () => {
  const editor = open();
  type('Title');

  formatCommands.heading1(editor.state, editor.dispatch.bind(editor), editor);
  expect(editor.state.doc.firstChild?.type.name).toBe('heading');
  expect(editor.state.doc.firstChild?.attrs.level).toBe(1);
  expect(activeMarks(editor.state)).toContain('heading1');

  formatCommands.heading1(editor.state, editor.dispatch.bind(editor), editor);
  expect(editor.state.doc.firstChild?.type.name).toBe('paragraph');
});

test('the code_block command toggles the block type', () => {
  const editor = open();
  type('const x = 1');

  formatCommands.code_block(editor.state, editor.dispatch.bind(editor), editor);
  expect(editor.state.doc.firstChild?.type.name).toBe('code_block');
  expect(activeMarks(editor.state)).toContain('code_block');

  formatCommands.code_block(editor.state, editor.dispatch.bind(editor), editor);
  expect(editor.state.doc.firstChild?.type.name).toBe('paragraph');
});

test('the ordered_list command wraps the paragraph in a numbered list', () => {
  const editor = open();
  type('one');

  formatCommands.ordered_list(editor.state, editor.dispatch.bind(editor), editor);
  expect(editor.state.doc.firstChild?.type.name).toBe('ordered_list');
  expect(activeMarks(editor.state)).toContain('ordered_list');
});

function run(action: 'bullet_list' | 'ordered_list' | 'blockquote'): void {
  const editor = view;
  if (!editor) throw new Error('no editor');
  formatCommands[action](editor.state, editor.dispatch.bind(editor), editor);
}

function caretInto(word: string): void {
  const editor = view;
  if (!editor) throw new Error('no editor');
  let position = -1;
  editor.state.doc.descendants((node, pos) => {
    if (node.isText && node.text === word) position = pos + 1;
  });
  if (position < 0) throw new Error(`no text node reading ${word}`);
  editor.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, position)));
}

test('the blockquote command lifts out of a quote instead of nesting another', () => {
  const editor = open();
  type('quoted');

  run('blockquote');
  expect(editor.state.doc.toString()).toBe('doc(blockquote(paragraph("quoted")))');

  run('blockquote');
  expect(editor.state.doc.toString()).toBe('doc(paragraph("quoted"))');
});

test('quoting selected lines leaves surrounding lines outside', () => {
  const editor = open();
  const doc = parseMatrixHtml('<p>one<br>two<br>three<br>four</p>');
  editor.updateState(EditorState.create({ doc, selection: TextSelection.create(doc, 15, 6) }));

  run('blockquote');

  expect(editor.state.doc.toString()).toBe(
    'doc(paragraph("one"), blockquote(paragraph("two", hard_break, "three")), paragraph("four"))'
  );
  run('blockquote');
  expect(editor.state.doc.toString()).toBe(
    'doc(paragraph("one"), paragraph("two", hard_break, "three"), paragraph("four"))'
  );
});

test('a caret on an empty line quotes only that line', () => {
  const editor = open();
  const doc = parseMatrixHtml('<p>one<br><br>three</p>');
  editor.updateState(EditorState.create({ doc, selection: TextSelection.create(doc, 5) }));

  run('blockquote');

  expect(editor.state.doc.toString()).toBe(
    'doc(paragraph("one"), blockquote(paragraph), paragraph("three"))'
  );
  expect(editor.state.selection.empty).toBe(true);
});

test('select-all toggles a quote with its trailing empty paragraph', () => {
  const editor = open();
  const doc = parseMatrixHtml('<blockquote><p>quoted</p></blockquote><p></p>');
  editor.updateState(EditorState.create({ doc, selection: new AllSelection(doc) }));

  run('blockquote');

  expect(editor.state.doc.toString()).toBe('doc(paragraph("quoted"), paragraph)');
});

test('the bullet_list command lifts out of a list from any item, not only the first', () => {
  const editor = open();
  type('one');
  run('bullet_list');
  editor.dispatch(editor.state.tr.split(editor.state.selection.from, 2));
  editor.dispatch(editor.state.tr.insertText('two'));
  caretInto('two');

  run('bullet_list');
  expect(editor.state.doc.toString()).toBe(
    'doc(bullet_list(list_item(paragraph("one"))), paragraph("two"))'
  );
  expect(activeMarks(editor.state)).not.toContain('bullet_list');
});

test('switching list type replaces the list rather than nesting one inside it', () => {
  const editor = open();
  type('one');
  run('bullet_list');
  expect(editor.state.doc.toString()).toBe('doc(bullet_list(list_item(paragraph("one"))))');

  run('ordered_list');
  expect(editor.state.doc.toString()).toBe('doc(ordered_list(list_item(paragraph("one"))))');
});

test('activeMarks reports a link mark covering the selection', () => {
  const editor = open();
  type('docs');
  const end = editor.state.doc.content.size;
  const href = { href: 'https://example.org' };
  editor.dispatch(editor.state.tr.addMark(1, end - 1, composerSchema.marks.link.create(href)));
  selectAll();

  expect(activeMarks(editor.state)).toContain('link');
});

test('a typed address becomes a link once it is finished', () => {
  open();
  type('see https://example.org/a_b ');

  const marks = marksOn('https://example.org/a_b');
  expect(marks).toEqual(['link']);
  expect(view?.state.doc.textContent).toBe('see https://example.org/a_b ');
});

test('a bare host is linked with a scheme it can be opened with', () => {
  open();
  type('www.example.org ');

  let href: string | null = null;
  view?.state.doc.descendants((node) => {
    const mark = node.marks.find((candidate) => candidate.type.name === 'link');
    if (mark) href = mark.attrs.href as string;
  });
  expect(href).toBe('https://www.example.org');
});

test('an address inside a code span is left alone', () => {
  open();
  type('`https://example.org` ');

  expect(marksOn('https://example.org')).toEqual(['code']);
});

test('a fence language followed by a space stays literal', () => {
  open();
  type('```rust ');

  const block = view?.state.doc.firstChild;
  expect(block?.type.name).toBe('paragraph');
  expect(block?.textContent).toBe('```rust ');
});

test('a space after a bare fence stays literal', () => {
  open();
  type('``` ');

  const block = view?.state.doc.firstChild;
  expect(block?.type.name).toBe('paragraph');
  expect(block?.textContent).toBe('``` ');
});

test('an unfinished fence stays literal', () => {
  open();
  type('```go');

  expect(view?.state.doc.firstChild?.type.name).toBe('paragraph');
  expect(view?.state.doc.textContent).toBe('```go');
});

test('three dashes stay literal while typing', () => {
  open();
  type('---');

  expect(view?.state.doc.textContent).toBe('---');
});

describe('typed Markdown', () => {
  test.each([
    ['**', '<strong>test</strong>'],
    ['*', '<em>test</em>'],
    ['__', '<strong>test</strong>'],
    ['_', '<em>test</em>'],
    ['~~', '<del>test</del>'],
    ['||', '<span data-mx-spoiler="">test</span>'],
    ['`', '<code>test</code>'],
    ['``', '<code>test</code>'],
    ['***', '<strong><em>test</em></strong>'],
  ])('typing between %s markers applies formatting', (delimiter, html) => {
    const editor = open();
    type(delimiter + delimiter);
    editor.dispatch(
      editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 1 + delimiter.length))
    );
    type('test');

    expect(editor.state.doc.textContent).toBe('test');
    expect(serializeComposer(editor.state.doc).formatted).toBe(html);
  });

  test('typing between markers preserves the following text and caret', () => {
    const editor = open();
    type('**** tail');
    editor.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 3)));
    type('test');

    expect(editor.state.selection.from).toBe(5);
    expect(serializeComposer(editor.state.doc).formatted).toBe('<strong>test</strong> tail');

    editor.dispatch(editor.state.tr.setSelection(Selection.atEnd(editor.state.doc)));
    type(' done');
    expect(serializeComposer(editor.state.doc).formatted).toBe('<strong>test</strong> tail done');
  });

  test('replacing text between markers keeps formatting', () => {
    const editor = open();
    editor.dispatch(editor.state.tr.insertText('**old**'));
    editor.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 3, 6)));
    type('new');

    expect(serializeComposer(editor.state.doc).formatted).toBe('<strong>new</strong>');
  });

  test('undo restores both markers', () => {
    const editor = open();
    type('****');
    editor.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 3)));
    type('t');

    expect(undoInputRule(editor.state, editor.dispatch)).toBe(true);
    expect(editor.state.doc.textContent).toBe('**t**');
    expect(serializeComposer(editor.state.doc).formatted).toBe(
      '<span>*</span><span>*</span>t<span>*</span><span>*</span>'
    );
  });

  test.each([
    ['**__', 3, '**test__'],
    ['__word', 2, '_test_word'],
  ])('typing into %s keeps unmatched or escaped markers literal', (source, position, expected) => {
    const editor = open();
    type(source);
    editor.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, position)));
    type('test');

    expect(editor.state.doc.textContent).toBe(expected);
    expect(serializeComposer(editor.state.doc).formatted).toBeNull();
  });

  test('an escaped marker the receiver would still pair is split', () => {
    const editor = open();
    type('\\****');
    editor.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 4)));
    type('test');

    expect(editor.state.doc.textContent).toBe('\\**test**');
    expect(serializeComposer(editor.state.doc).formatted).toBe(
      '\\<span>*</span><span>*</span>test<span>*</span><span>*</span>'
    );
  });

  test('markers inside code stay literal', () => {
    const editor = open();
    type('`****`');
    editor.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 3)));
    type('test');

    expect(serializeComposer(editor.state.doc).formatted).toBe('<code>**test**</code>');
  });

  test.each([
    ['***both***', '<strong><em>both</em></strong>'],
    ['say ***both*** now', 'say <strong><em>both</em></strong> now'],
    ['__bold__', '<strong>bold</strong>'],
    ['**a*b**', '<strong>a*b</strong>'],
    ['**a *b* c**', '<strong>a <em>b</em> c</strong>'],
    ['**a `b` c**', '<strong>a <code>b</code> c</strong>'],
    ['`a` **b**', '<code>a</code> <strong>b</strong>'],
    ['**💜a*b**', '<strong>💜a*b</strong>'],
    ['[label](https://example.org)', '<a href="https://example.org">label</a>'],
    [
      '[**label**](https://example.org)',
      '<a href="https://example.org"><strong>label</strong></a>',
    ],
    ['`code` next', '<code>code</code> next'],
    ['``code ` tick`` next', '<code>code ` tick</code> next'],
    ['```code `` tick``` next', '<code>code `` tick</code> next'],
    ['` **literal** `', '<code>**literal**</code>'],
    ['`` ` ``', '<code>`</code>'],
    ['`a\\`', '<code>a\\</code>'],
  ])('%s renders as Markdown', (source, html) => {
    const editor = open();
    type(source);
    expect(serializeComposer(editor.state.doc).formatted).toBe(html);
  });

  test.each([
    '\\*literal\\*',
    '\\_literal\\_',
    '\\||literal\\||',
    '\\`literal\\`',
    '---literal',
    '***',
    '``code`',
    '`code``',
    '[label](javascript:alert(1))',
  ])('%s stays literal', (source) => {
    const editor = open();
    type(source);
    expect(editor.state.doc.textContent).toBe(source);
    expect(serializeComposer(editor.state.doc).formatted).toBeNull();
  });

  test('inline code keeps stored formatting', () => {
    const editor = open();
    editor.dispatch(editor.state.tr.addStoredMark(composerSchema.marks.strong.create()));
    type('`code` next');
    expect(serializeComposer(editor.state.doc).formatted).toBe(
      '<strong><code>code</code> next</strong>'
    );
  });

  test('Markdown formatting preserves mentions', () => {
    const editor = open();
    const mention = composerSchema.nodes.mention.create({
      userId: '@one:example.org',
      name: 'One',
    });
    const tr = editor.state.tr.replaceWith(
      0,
      editor.state.doc.content.size,
      composerSchema.nodes.paragraph.create(null, [composerSchema.text('**hello '), mention])
    );
    editor.dispatch(tr.setSelection(Selection.atEnd(tr.doc)));
    type('**');
    expect(editor.state.doc.firstChild?.lastChild?.type.name).toBe('mention');
    expect(editor.state.doc.firstChild?.lastChild?.attrs.userId).toBe('@one:example.org');
    expect(serializeComposer(editor.state.doc).mentions.user_ids).toEqual(['@one:example.org']);
  });
});

test.each(['2 * 3 * 4', 'a ** b ** c', 'x ~~ y ~~ z', 'p _ q _ r'])(
  'delimiters beside whitespace do not format %j',
  (text) => {
    open();
    type(text);

    expect(view?.state.doc.textContent).toBe(text);
  }
);

test('the code_block command spells atoms out instead of dropping them', () => {
  open();
  type('hey ');
  const editor = view;
  if (!editor) throw new Error('no editor');
  editor.dispatch(
    editor.state.tr.replaceSelectionWith(
      composerSchema.nodes.mention.create({ userId: '@a:example.org', name: 'A' })
    )
  );
  formatCommands.code_block(editor.state, editor.dispatch);

  expect(editor.state.doc.firstChild?.type.name).toBe('code_block');
  expect(editor.state.doc.firstChild?.textContent).toBe('hey A');
});

describe('toolbar block insertion', () => {
  test('a horizontal rule is inserted and the caret lands after it', () => {
    open();
    type('above');
    const editor = view;
    if (!editor) throw new Error('no editor');
    expect(formatCommands.horizontal_rule(editor.state, editor.dispatch)).toBe(true);

    expect(editor.state.doc.child(1).type.name).toBe('horizontal_rule');
  });

  test('a table arrives with a header row and two body rows of two cells', () => {
    open();
    const editor = view;
    if (!editor) throw new Error('no editor');
    expect(formatCommands.table(editor.state, editor.dispatch)).toBe(true);

    const table = editor.state.doc.firstChild;
    expect(table?.type.name).toBe('table');
    expect(table?.childCount).toBe(3);
    expect(table?.firstChild?.firstChild?.type.name).toBe('table_header');
    expect(table?.child(1).firstChild?.type.name).toBe('table_cell');
    expect(table?.child(1).childCount).toBe(2);
  });

  test('a collapsible section arrives with a summary and a body', () => {
    open();
    const editor = view;
    if (!editor) throw new Error('no editor');
    expect(formatCommands.details(editor.state, editor.dispatch)).toBe(true);

    const details = editor.state.doc.firstChild;
    expect(details?.type.name).toBe('details');
    expect(details?.firstChild?.type.name).toBe('summary');
    expect(details?.child(1).type.name).toBe('paragraph');
  });

  test('a new collapsible section puts the caret in its summary', () => {
    open();
    type('before');
    const editor = view;
    if (!editor) throw new Error('no editor');
    formatCommands.details(editor.state, editor.dispatch);

    expect(editor.state.selection.empty).toBe(true);
    expect(editor.state.selection.$from.parent.type.name).toBe('summary');
  });
});

describe('markdown wrap on a select-all', () => {
  test('wraps the text inside the paragraph and keeps the selection', () => {
    open();
    type('hello');
    const editor = view;
    if (!editor) throw new Error('no editor');
    editor.dispatch(editor.state.tr.setSelection(new AllSelection(editor.state.doc)));
    const strike = markdownFormatCommands.strike;
    expect(strike?.(editor.state, editor.dispatch)).toBe(true);

    expect(editor.state.doc.childCount).toBe(1);
    expect(editor.state.doc.textContent).toBe('~~hello~~');
    expect(editor.state.selection.empty).toBe(false);
  });
});

describe('activeMarks reports the block the caret is in', () => {
  function activeAfter(command: keyof typeof formatCommands): string[] {
    open();
    type('x');
    const editor = view;
    if (!editor) throw new Error('no editor');
    formatCommands[command](editor.state, editor.dispatch);
    return activeMarks(editor.state);
  }

  test.each([
    ['bullet_list', 'bullet_list'],
    ['ordered_list', 'ordered_list'],
    ['blockquote', 'blockquote'],
    ['code_block', 'code_block'],
    ['heading1', 'heading1'],
    ['heading2', 'heading2'],
    ['heading3', 'heading3'],
  ] as const)('%s', (command, expected) => {
    expect(activeAfter(command)).toEqual([expected]);
  });

  test('a table and a section report themselves once the caret is inside', () => {
    open();
    const editor = view;
    if (!editor) throw new Error('no editor');
    formatCommands.table(editor.state, editor.dispatch);
    editor.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 3)));
    expect(activeMarks(editor.state)).toEqual(['table']);

    open();
    const second = view;
    if (!second) throw new Error('no editor');
    formatCommands.details(second.state, second.dispatch);
    second.dispatch(second.state.tr.setSelection(TextSelection.create(second.state.doc, 2)));
    expect(activeMarks(second.state)).toEqual(['details']);
  });
});

describe('autolink edge cases', () => {
  test('a Unicode whitespace character ends an address', () => {
    open();
    type('https://a.b/c\u0085');

    expect(marksOn('https://a.b/c')).toEqual(['link']);
  });

  test('an address already inside a link is not linked again', () => {
    open();
    const editor = view;
    if (!editor) throw new Error('no editor');
    editor.dispatch(
      editor.state.tr
        .insertText('https://a.b')
        .addMark(1, 12, composerSchema.marks.link.create({ href: 'https://other' }))
    );
    type(' ');

    const hrefs: string[] = [];
    editor.state.doc.descendants((node) => {
      for (const mark of node.marks)
        if (mark.type.name === 'link') hrefs.push(mark.attrs.href as string);
    });
    expect(hrefs).toEqual(['https://other']);
  });

  test('a closing paren ends the address and is kept', () => {
    open();
    type('(see https://a.b/c) ok');

    expect(view?.state.doc.textContent).toBe('(see https://a.b/c) ok');
    expect(marksOn('https://a.b/c')).toEqual(['link']);
  });

  test.each([
    [
      'https://en.wikipedia.org/wiki/Abigail_(name)',
      'https://en.wikipedia.org/wiki/Abigail_(name)',
    ],
    ['https://a.b/c_(d)_e', 'https://a.b/c_(d)_e'],
    ['(see https://a.b/c_(d))', 'https://a.b/c_(d)'],
    ['https://a.b/c_(d).', 'https://a.b/c_(d)'],
  ])('balanced parens in %j stay in the link', (text, address) => {
    open();
    type(`${text} ok`);

    expect(links()).toEqual([`${address}=${address}`]);
    if (!view) throw new Error('no editor');
    expect(serializeComposer(view.state.doc).formatted).toContain(`href="${address}"`);
  });

  test.each(['.', ',', '?', '!', ':', ';', '."'])('trailing %j is left out of the link', (tail) => {
    open();
    type(`go to https://a.b/c${tail} now`);

    expect(view?.state.doc.textContent).toBe(`go to https://a.b/c${tail} now`);
    expect(marksOn('https://a.b/c')).toEqual(['link']);
  });
});

function links(): string[] {
  const found: string[] = [];
  view?.state.doc.descendants((node) => {
    for (const mark of node.marks)
      if (mark.type.name === 'link') found.push(`${node.text}=${mark.attrs.href}`);
  });
  return found;
}

function deleteBack(count: number): void {
  const editor = view;
  if (!editor) throw new Error('no editor');
  const { from } = editor.state.selection;
  editor.dispatch(editor.state.tr.delete(from - count, from));
}

describe('autolinks', () => {
  test('an address typed past a linked prefix is linked whole', () => {
    open();
    type('https://github ');
    deleteBack(1);
    type('.com/shibco/ableton-linux');

    expect(links()).toEqual([
      'https://github.com/shibco/ableton-linux=https://github.com/shibco/ableton-linux',
    ]);
  });

  test('an address is linked as it grows, with no delimiter typed', () => {
    open();
    type('go to https://a.b/c');

    expect(links()).toEqual(['https://a.b/c=https://a.b/c']);
  });

  test('deleting into an address shortens its link', () => {
    open();
    type('https://a.b/c ');
    deleteBack(3);

    expect(links()).toEqual(['https://a.b=https://a.b']);
  });

  test('an address that stops being one loses its link', () => {
    open();
    type('https://a ');
    deleteBack(10);
    type('a ');

    expect(links()).toEqual([]);
  });

  test('a bare host is linked with a scheme it can be opened with', () => {
    open();
    type('www.example.org');

    expect(links()).toEqual(['www.example.org=https://www.example.org']);
  });

  test('trailing punctuation stays out of the link', () => {
    open();
    type('see https://a.b/c.');

    expect(links()).toEqual(['https://a.b/c=https://a.b/c']);
  });

  test('a link made by hand is left alone while its text is edited', () => {
    const editor = open();
    editor.dispatch(
      editor.state.tr
        .insertText('docs')
        .addMark(1, 5, composerSchema.marks.link.create({ href: 'https://example.org' }))
    );
    editor.dispatch(editor.state.tr.setSelection(Selection.atEnd(editor.state.doc)));
    type('.com');

    expect(links()).toEqual(['docs=https://example.org']);
  });

  test('removing the link from an address does not bring it back', () => {
    const editor = open();
    type('https://a.b ');
    editor.dispatch(editor.state.tr.removeMark(1, 12, composerSchema.marks.link));

    expect(links()).toEqual([]);
  });

  test('code is not linked', () => {
    open();
    type('`https://a.b` ');

    expect(links()).toEqual([]);
  });

  test('the link is not an undo step of its own', () => {
    const editor = open();
    type('https://a.b');
    undo(editor.state, editor.dispatch);

    expect(editor.state.doc.textContent).toBe('');
  });
});

describe('ordered list numbering', () => {
  test('a number continuing the list joins it, another number starts a new list', () => {
    open();
    type('1. a');
    const editor = view;
    if (!editor) throw new Error('no editor');
    editor.dispatch(
      editor.state.tr.insert(editor.state.doc.content.size, composerSchema.nodes.paragraph.create())
    );
    editor.dispatch(editor.state.tr.setSelection(Selection.atEnd(editor.state.doc)));
    type('2. b');
    expect(editor.state.doc.childCount).toBe(1);
    expect(editor.state.doc.firstChild?.childCount).toBe(2);

    editor.dispatch(
      editor.state.tr.insert(editor.state.doc.content.size, composerSchema.nodes.paragraph.create())
    );
    editor.dispatch(editor.state.tr.setSelection(Selection.atEnd(editor.state.doc)));
    type('7. c');
    expect(editor.state.doc.childCount).toBe(2);
    expect(editor.state.doc.child(1).attrs.order).toBe(7);
  });
});

describe('mark rules', () => {
  test('an empty pair of delimiters is left alone', () => {
    open();
    type('a **** b');
    expect(view?.state.doc.textContent).toBe('a **** b');
  });

  test('a rule typed inside a heading applies there', () => {
    open();
    type('# a **b**');
    expect(view?.state.doc.firstChild?.type.name).toBe('heading');
    expect(marksOn('b')).toEqual(['strong']);
  });
});
