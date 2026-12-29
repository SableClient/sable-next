// @vitest-environment happy-dom

import { afterEach, expect, test, vi } from 'vitest';

import { preferences } from '#lib/settings/preferences.svelte.js';

import { composerNodeViews, type EmoteMedia } from './node-views';
import { composerSchema } from './schema';

const { mention, emoticon } = composerSchema.nodes;

afterEach(() => {
  preferences.autoplayStickers = true;
  vi.restoreAllMocks();
});

function views(media: Partial<EmoteMedia> = {}): ReturnType<typeof composerNodeViews> {
  return composerNodeViews({
    cached: () => undefined,
    load: () => Promise.resolve('blob:emote'),
    hold: () => () => {},
    ...media,
  });
}

function build(
  name: 'mention' | 'emoticon',
  node: Parameters<ReturnType<typeof composerNodeViews>[string]>[0],
  media?: Partial<EmoteMedia>
): ReturnType<ReturnType<typeof composerNodeViews>[string]> {
  return views(media)[name](node, null as never, () => 0, [], null as never);
}

test('a mention keeps its name out of the DOM text and the caret out of the atom', () => {
  const view = build('mention', mention.create({ userId: '@one:example.org', name: 'Member One' }));

  expect(view.dom.textContent).toBe('');
  expect(view.dom.querySelector('.composer-mention-label')).toHaveAttribute(
    'data-label',
    'Member One'
  );
  expect(view.dom.contentEditable).toBe('false');
  expect(view.dom.title).toBe('@one:example.org');
  expect(view.dom.querySelector('button')).toHaveAttribute('aria-label', 'Remove mention link');
});

test('a mention can be unlinked', () => {
  const unlink = vi.fn();
  const node = mention.create({ userId: '@one:example.org', name: 'Member One' });
  const view = composerNodeViews(
    {
      cached: () => undefined,
      load: () => Promise.resolve('blob:emote'),
      hold: () => () => {},
    },
    unlink
  )['mention'](node, null as never, () => 4, [], null as never);

  view.dom.querySelector('button')?.click();

  expect(unlink).toHaveBeenCalledWith(4);
});

test('an uncached emote shows its shortcode until the bytes arrive', async () => {
  const view = build(
    'emoticon',
    emoticon.create({ url: 'mxc://example.org/wave', shortcode: 'wave' })
  );

  expect(view.dom.textContent).toBe(':wave:');

  await vi.waitFor(() => {
    expect(view.dom.querySelector('img')?.getAttribute('src')).toBe('blob:emote');
  });
});

test('a pack that stores its address as the description still shows the shortcode', () => {
  const view = build(
    'emoticon',
    emoticon.create({
      url: 'mxc://example.org/wave',
      shortcode: 'wave',
      body: 'mxc://example.org/wave',
    })
  );

  expect(view.dom.textContent).toBe(':wave:');
});

test('an emote destroyed before its bytes arrive does not paint', async () => {
  let settle: (src: string) => void = () => undefined;
  const view = build(
    'emoticon',
    emoticon.create({ url: 'mxc://example.org/wave', shortcode: 'wave' }),
    {
      load: () =>
        new Promise<string>((resolve) => {
          settle = resolve;
        }),
    }
  );

  view.destroy?.();
  settle('blob:emote');
  await Promise.resolve();

  expect(view.dom.querySelector('img')).toBeNull();
  expect(view.dom.textContent).toBe(':wave:');
});

const { image } = composerSchema.nodes;

test('an inline image shows its alt text until the bytes arrive, then paints', async () => {
  const release = vi.fn();
  const view = views({ hold: () => release })['image'](
    image.create({ src: 'mxc://example.org/pic', alt: 'a cat' }),
    null as never,
    () => 0,
    [],
    null as never
  );

  expect(view.dom.textContent).toBe('a cat');
  await vi.waitFor(() => {
    expect(view.dom.querySelector('img')?.getAttribute('src')).toBe('blob:emote');
  });
  expect(view.dom.querySelector('img')?.alt).toBe('a cat');

  view.destroy?.();
  expect(release).toHaveBeenCalledOnce();
});

test('an image whose bytes never arrive keeps its label and does not throw', async () => {
  const view = views({ load: () => Promise.reject(new Error('gone')) })['image'](
    image.create({ src: 'mxc://example.org/pic', alt: 'lost' }),
    null as never,
    () => 0,
    [],
    null as never
  );
  await Promise.resolve();
  await Promise.resolve();
  expect(view.dom.textContent).toBe('lost');
});

test('a collapsible section stays open while it is written', () => {
  const view = views().details(
    composerSchema.nodes.details.createAndFill() as never,
    null as never,
    () => 0,
    [],
    null as never
  );
  const dom = view.dom as HTMLDetailsElement;
  expect(dom.open).toBe(true);
  expect(view.contentDOM).toBe(dom);

  dom.open = false;
  dom.dispatchEvent(new Event('toggle'));

  expect(dom.open).toBe(true);
});
