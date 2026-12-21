import { afterEach, expect, test } from 'vitest';

import { selectionCopyText } from './selection-copy';

const format = (timestamp: number): string => `t${String(timestamp)}`;

function message(sender: string, time: number, body: string): string {
  return `<article data-copy-sender="${sender}" data-copy-time="${String(time)}">
    <header>${sender} <time>hover</time></header>
    <div data-copy-body><div class="formatted-body">${body}</div><span class="edited">(edited)</span></div>
    <div class="reactions">+1</div>
  </article>`;
}

function timeline(): HTMLElement {
  const root = document.createElement('div');
  root.innerHTML =
    message('Ada', 1, '<p>hello <img data-mx-emoticon data-shortcode="blob" alt=":blob:"></p>') +
    message('Bob', 2, '<p>one</p><pre>a\nb</pre>') +
    message('Cy', 3, '<p>last</p>');
  document.body.append(root);
  return root;
}

function select(from: Node, fromOffset: number, to: Node, toOffset: number): Selection {
  const selection = getSelection() as Selection;
  const range = document.createRange();
  range.setStart(from, fromOffset);
  range.setEnd(to, toOffset);
  selection.removeAllRanges();
  selection.addRange(range);
  return selection;
}

afterEach(() => {
  document.body.replaceChildren();
});

test('a selection across messages becomes headed plain text without the chrome', () => {
  const root = timeline();
  const articles = root.querySelectorAll('article');
  const selection = select(articles[0], 0, articles[2], articles[2].childNodes.length);
  expect(selectionCopyText(selection, root, format)).toBe(
    'Ada, t1\nhello :blob:\n\nBob, t2\none\na\nb\n\nCy, t3\nlast'
  );
});

test('a selection that starts and ends in the same message keeps the browser default', () => {
  const root = timeline();
  const text = root.querySelectorAll('.formatted-body')[1];
  const selection = select(text, 0, text, text.childNodes.length);
  expect(selectionCopyText(selection, root, format)).toBeNull();
});

test('a selection reaching outside the timeline keeps the browser default', () => {
  const root = timeline();
  const composer = document.createElement('div');
  composer.textContent = 'draft';
  document.body.append(composer);
  const selection = select(root.querySelector('article') as Node, 0, composer, 1);
  expect(selectionCopyText(selection, root, format)).toBeNull();
});

test('a selection that only brushes the next message keeps the browser default', () => {
  const root = timeline();
  const articles = root.querySelectorAll('article');
  const first = articles[0].querySelector('.formatted-body') as Node;
  const selection = select(first, 0, articles[1], 0);
  expect(selectionCopyText(selection, root, format)).toBeNull();
});

test('consecutive messages from one sender share a header', () => {
  const root = document.createElement('div');
  root.innerHTML = message('Ada', 1, '<p>one</p>') + message('Ada', 2, '<p>two</p>');
  document.body.append(root);
  const articles = root.querySelectorAll('article');
  const selection = select(articles[0], 0, articles[1], articles[1].childNodes.length);
  expect(selectionCopyText(selection, root, format)).toBe('Ada, t1\none\ntwo');
});

test('media captions are copied and table cells stay apart', () => {
  const root = document.createElement('div');
  root.innerHTML =
    message('Ada', 1, '<table><tr><td>a</td><td>b</td></tr></table>') +
    `<article data-copy-sender="Bob" data-copy-time="2">
      <div data-copy-body><img alt="photo.png"><p data-copy-body>sunset</p></div>
    </article>` +
    `<article data-copy-sender="Cy" data-copy-time="3">
      <div data-copy-body><video></video><div class="formatted-body"><p>the <b>sea</b></p></div></div>
    </article>`;
  document.body.append(root);
  const articles = root.querySelectorAll('article');
  const selection = select(articles[0], 0, articles[2], articles[2].childNodes.length);
  expect(selectionCopyText(selection, root, format)).toBe(
    'Ada, t1\na\tb\n\nBob, t2\nsunset\n\nCy, t3\nthe sea'
  );
});
