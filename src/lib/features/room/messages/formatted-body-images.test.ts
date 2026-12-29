import { Window } from 'happy-dom';
import { expect, test, vi } from 'vitest';

import type { CoreClient } from '#lib/core/client.svelte.js';
import { holdMediaUrl, loadMediaUrl, recoverMediaUrl } from '#lib/ui/media-url.js';

import { FormattedBodyImages } from './formatted-body-images';
import { isOversizedSvg } from '#lib/ui/media-url.js';

vi.mock('#lib/ui/media-url.js', () => ({
  cachedMediaUrl: () => 'blob:fixture',
  discardMediaUrl: vi.fn(),
  holdMediaUrl: vi.fn(() => () => {}),
  isOversizedSvg: vi.fn(() => false),
  loadMediaUrl: vi.fn(),
  mediaUrlShown: vi.fn(),
  recoverMediaUrl: vi.fn(),
  retryMediaUrl: vi.fn(),
}));

const images = new FormattedBodyImages(
  {} as CoreClient,
  () => '',
  () => {}
);

test.each([
  '<img src="mxc://example.org/image" alt="Photo">',
  "<img src='mxc://example.org/image' alt='Photo'>",
  '<img src=mxc://example.org/image alt=Photo>',
  '<IMG SRC = "mxc://example.org/image" alt="Photo">',
])('defers image requests before inserting HTML: %s', (html) => {
  const deferred = images.defer(html);
  expect(deferred).toMatch(/data-sable-src\s*=/i);
  expect(deferred).not.toMatch(/\s+src\s*=/i);
});

test('leaves source-like text and other attributes alone', () => {
  const html = '<p>src="mxc://example.org/image"</p><img data-src="backup" alt="Photo">';
  expect(images.defer(html)).toBe(html);
});

test.each(
  [
    'https://tracker.example/pixel',
    'http://tracker.example/pixel',
    '//tracker.example/pixel',
    '/pixel',
    'data:image/png;base64,AAAA',
    'blob:https://tracker.example/pixel',
    'https&#58;//tracker.example/pixel',
    'mxc://example.org/',
  ].flatMap((source) => ['', 'data-mx-emoticon'].map((marker) => ({ source, marker })))
)('rejects $source ($marker)', ({ source, marker }) => {
  vi.clearAllMocks();
  const window = new Window();
  const node = window.document.createElement('div');
  const paint = vi.fn();
  const resolver = new FormattedBodyImages({} as CoreClient, () => 'wave', paint);
  node.innerHTML = resolver.defer(`<img ${marker} src="${source}" alt="wave">`);
  expect(node.querySelector('img')?.hasAttribute('src')).toBe(false);
  resolver.attach(node as unknown as HTMLElement, false);
  expect(node.querySelector('img')).toBeNull();
  expect(node.textContent).toBe('wave');
  expect(holdMediaUrl).not.toHaveBeenCalled();
  expect(loadMediaUrl).not.toHaveBeenCalled();
  expect(paint).not.toHaveBeenCalled();
});

test.each(['alt=":photo:"', 'title=":photo:"', 'title="photo" height="32"'])(
  'keeps unmarked images ordinary with %s',
  (attributes) => {
    const window = new Window();
    const node = window.document.createElement('div');
    node.innerHTML = images.defer(`<img src="mxc://example.org/photo" ${attributes}>`);
    images.attach(node as unknown as HTMLElement, false);
    expect(node.querySelector('img')?.hasAttribute('data-mx-emoticon')).toBe(false);
  }
);

test.each(['', 'legacy-value'])('recognizes an emote marker with value %s', (value) => {
  const window = new Window();
  const node = window.document.createElement('div');
  const paint = vi.fn();
  const resolver = new FormattedBodyImages({} as CoreClient, () => '', paint);
  node.innerHTML = resolver.defer(`<img data-mx-emoticon="${value}" src="mxc://example.org/wave">`);
  resolver.attach(node as unknown as HTMLElement, false);
  expect(paint).toHaveBeenCalledWith(node.querySelector('img'), 'blob:fixture');
});

test('shows the label of an oversized SVG instead of painting it', () => {
  vi.mocked(isOversizedSvg).mockReturnValueOnce(true);
  const window = new Window();
  const node = window.document.createElement('div');
  const paint = vi.fn();
  const resolver = new FormattedBodyImages({} as CoreClient, () => 'wave', paint);
  node.innerHTML = resolver.defer('<img data-mx-emoticon src="mxc://example.org/huge" alt="wave">');
  resolver.attach(node as unknown as HTMLElement, false);
  expect(paint).not.toHaveBeenCalled();
  expect(node.querySelector('img')).toBeNull();
  expect(node.textContent).toBe('wave');
});

test('a broken emote is repainted from a new address, then falls back to its label', async () => {
  vi.mocked(recoverMediaUrl).mockResolvedValueOnce('blob:recovered').mockReturnValueOnce(null);
  const window = new Window();
  const node = window.document.createElement('div');
  window.document.body.append(node);
  const paint = vi.fn();
  const resolver = new FormattedBodyImages({} as CoreClient, () => ':wave:', paint);
  node.innerHTML = resolver.defer('<img data-mx-emoticon src="mxc://example.org/wave" alt="wave">');
  resolver.attach(node as unknown as HTMLElement, false);
  const image = node.querySelector('img');

  image?.dispatchEvent(new window.Event('error'));
  await vi.waitFor(() => {
    expect(paint).toHaveBeenLastCalledWith(image, 'blob:recovered');
  });

  image?.dispatchEvent(new window.Event('error'));
  expect(node.querySelector('img')).toBeNull();
  expect(node.textContent).toBe(':wave:');
});
