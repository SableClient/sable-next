const BODY = '[data-copy-body] > .formatted-body, p[data-copy-body]';
const BLOCKS = new Set([
  'ADDRESS',
  'BLOCKQUOTE',
  'DIV',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'HR',
  'LI',
  'OL',
  'P',
  'PRE',
  'TABLE',
  'TR',
  'UL',
]);

function shortcodeOf(image: HTMLImageElement): string {
  const label = (image.dataset.shortcode || image.alt || image.title).replace(/^:|:$/g, '');
  return label ? `:${label}:` : '';
}

function appendText(node: Node, out: string[]): void {
  if (node.nodeType === Node.TEXT_NODE) {
    out.push(node.nodeValue ?? '');
    return;
  }
  if (!(node instanceof Element) || node.hasAttribute('data-copy-skip')) return;
  if (node instanceof HTMLImageElement) {
    out.push(node.dataset.mxEmoticon === undefined ? node.alt : shortcodeOf(node));
    return;
  }
  if (node.tagName === 'BR') {
    out.push('\n');
    return;
  }
  if ((node.tagName === 'TD' || node.tagName === 'TH') && node.previousElementSibling)
    out.push('\t');
  const block = BLOCKS.has(node.tagName);
  if (block && out.length > 0 && !out.at(-1)?.endsWith('\n')) out.push('\n');
  for (const child of node.childNodes) appendText(child, out);
  if (block && !out.at(-1)?.endsWith('\n')) out.push('\n');
}

function bodyText(fragment: DocumentFragment): string {
  const out: string[] = [];
  for (const child of fragment.childNodes) appendText(child, out);
  return out.join('').trim();
}

function clampedTo(range: Range, body: Element): Range | null {
  if (!range.intersectsNode(body)) return null;
  const part = document.createRange();
  part.selectNodeContents(body);
  if (range.compareBoundaryPoints(Range.START_TO_START, part) > 0) {
    part.setStart(range.startContainer, range.startOffset);
  }
  if (range.compareBoundaryPoints(Range.END_TO_END, part) < 0) {
    part.setEnd(range.endContainer, range.endOffset);
  }
  return part;
}

/** Null leaves the copy to the browser, which is right unless the selection spans several messages. */
export function selectionCopyText(
  selection: Selection | null,
  timeline: Element,
  formatTime: (timestamp: number) => string
): string | null {
  if (!selection || selection.rangeCount !== 1 || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (!timeline.contains(range.commonAncestorContainer)) return null;
  const messages = [...timeline.querySelectorAll<HTMLElement>('article[data-copy-sender]')].filter(
    (message) => range.intersectsNode(message)
  );
  if (messages.length < 2) return null;

  const blocks: { sender: string; time: number; texts: string[] }[] = [];
  let copied = 0;
  for (const message of messages) {
    const text = [...message.querySelectorAll(BODY)]
      .map((body) => clampedTo(range, body))
      .map((part) => (part ? bodyText(part.cloneContents()) : ''))
      .filter(Boolean)
      .join('\n');
    if (!text) continue;
    copied += 1;
    const sender = message.dataset.copySender ?? '';
    const last = blocks.at(-1);
    if (last?.sender === sender) last.texts.push(text);
    else blocks.push({ sender, time: Number(message.dataset.copyTime), texts: [text] });
  }
  if (copied < 2) return null;
  if (blocks.length === 1) return blocks[0].texts.join('\n');
  return blocks
    .map(({ sender, time, texts }) => `${sender}, ${formatTime(time)}\n${texts.join('\n')}`)
    .join('\n\n');
}
