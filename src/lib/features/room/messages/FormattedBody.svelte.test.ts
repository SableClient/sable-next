import type { MatrixLink, RoomPreviewView } from '#src/generated/protocol';
// @vitest-environment happy-dom

import { fireEvent, render, screen, type RenderResult } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { tick } from 'svelte';
import { afterEach, expect, onTestFinished, test, vi } from 'vitest';

const roomList = vi.hoisted(() => ({
  rooms: [] as { room_id: string; canonical_alias: string | null; name: string | null }[],
}));

vi.mock('#lib/rooms/room-list.svelte.js', () => ({
  useRoomList: () => roomList,
}));

vi.mock('#lib/core/context.js');
vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));
vi.mock('#lib/platform/clipboard.js', () => ({ copyText: vi.fn(() => Promise.resolve()) }));
import { goto } from '#lib/test-support/app-navigation.js';

import { core as baseCore } from '#lib/core/__mocks__/context.js';
import { copyText } from '#lib/platform/clipboard.js';

const core = baseCore;
Object.assign(core.rpc.rooms, { preview: vi.fn<() => Promise<{ name: string | null }>>() });
const timeline = Object.assign(baseCore.rpc.timeline, {
  eventItems: vi.fn<() => Promise<unknown[]>>(() => Promise.resolve([])),
});

import { mediaPreviewSettings } from '#lib/settings/media-previews.svelte.js';
import { preferences } from '#lib/settings/preferences.svelte.js';
import { markdownToContent } from '#lib/model/model.js';
import { formatMessageTimestamp } from '#lib/ui/date-time.js';

import FormattedBody from './FormattedBody.svelte';
import FormattedBodyHarness from './FormattedBodyHarness.test.svelte';
import FormattedBodyMediaHarness from './FormattedBodyMediaHarness.test.svelte';
import { mockStillFrames, STILL } from '#lib/test-support/still-frame.js';

const user = userEvent.setup();
const link = () => screen.getByRole('link');

afterEach(() => {
  core.fetchMedia.mockReset();
  core.rpc.rooms.preview.mockReset();
  core.rpc.rooms.preview.mockResolvedValue({ name: null } as RoomPreviewView);
  roomList.rooms = [];
  preferences.pauseAnimationsWhenInactive = false;
  preferences.mediaAutoLoad = 'on';
  mediaPreviewSettings.global = {};
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test('keeps table semantics inside a keyboard-accessible scroller', async () => {
  render(FormattedBody, {
    props: { html: '<table><tr><th>Name</th></tr><tr><td>Alice</td></tr></table>' },
  });
  await tick();
  const table = screen.getByRole('table');
  expect(screen.getByRole('columnheader')).toHaveTextContent('Name');
  expect(screen.getByRole('cell')).toHaveTextContent('Alice');
  const scroller = table.parentElement;
  expect(scroller).toHaveClass('table-scroll');
  scroller?.focus();
  expect(scroller).toHaveFocus();
});

test.each(['link.sable.moe', 'matrix.to'])(
  'opens %s links through the room-level handler',
  async (host) => {
    const onMatrixLink = vi.fn();
    const onDocumentClick = vi.fn();
    document.addEventListener('click', onDocumentClick);
    render(FormattedBody, {
      props: {
        html: `<a href="https://${host}/#/!room:example.org/$event">Message</a>`,
        onMatrixLink,
      },
    });
    await tick();

    await user.click(link());

    expect(onMatrixLink).toHaveBeenCalledWith(
      { kind: 'event', room_id: '!room:example.org', event_id: '$event' },
      expect.any(HTMLAnchorElement)
    );
    expect(onDocumentClick).not.toHaveBeenCalled();
    document.removeEventListener('click', onDocumentClick);
  }
);

test('opens links on the custom link host through the room-level handler', async () => {
  preferences.matrixLinkSelector = 'custom';
  preferences.matrixLinkCustom = 'links.example.org';
  onTestFinished(() => {
    preferences.matrixLinkSelector = 'sable';
    preferences.matrixLinkCustom = '';
  });
  const onMatrixLink = vi.fn();
  render(FormattedBody, {
    props: {
      html: '<a href="https://links.example.org/#/!room:example.org/$event">Message</a>',
      onMatrixLink,
    },
  });
  await tick();

  await user.click(link());

  expect(onMatrixLink).toHaveBeenCalledWith(
    { kind: 'event', room_id: '!room:example.org', event_id: '$event' },
    expect.any(HTMLAnchorElement)
  );
});

test.each([
  '<a href="matrix:u/ana:example.org">Ana</a>',
  '<a href="matrix:somethingnewer/abc">Future</a>',
])('never lets a matrix: link reach the browser: %s', async (html) => {
  render(FormattedBody, { props: { html } });
  await tick();

  expect(await fireEvent.click(link())).toBe(false);
});

test.each([
  ['\u2190', '@casey'],
  ['Ana', '@casey'],
  ['hello', '@casey'],
  ['https://matrix.to/#/@casey:example.org', '@casey'],
])('labels a user mention %s with the member name', async (label, expected) => {
  render(FormattedBody, {
    props: { html: `<a href="https://matrix.to/#/@casey:example.org">${label}</a>` },
  });
  await tick();

  expect(screen.getByRole('link', { name: expected })).toHaveAttribute('data-matrix-link', 'user');
});

test.each([
  ['@casey:example.org', '@casey:example.org'],
  ['@mallory:example.org', '@casey'],
])('keeps a linked bare user ID %s as written', async (label, expected) => {
  render(FormattedBody, {
    props: { html: `<a href="matrix:u/casey:example.org" data-bare-user-id="">${label}</a>` },
  });
  await tick();

  expect(screen.getByRole('link', { name: expected })).toHaveAttribute('data-matrix-link', 'user');
});

test('turns a room permalink whose label is its href into a room mention', async () => {
  const url = 'https://matrix.to/#/!6DYBIzUfDoKmqk53wyRqcod2G7LTcR9fEm9XBfaenNI?via=sable.moe';
  render(FormattedBody, {
    props: { html: `<a href="${url}">${url}</a>` },
  });
  await tick();

  const anchor = screen.getByRole('link', { name: '!6DYBIzUfDoKmqk53wyRqcod2G7LTcR9fEm9XBfaenNI' });
  expect(anchor).toHaveAttribute('href', url);
  expect(anchor).toHaveAttribute('data-matrix-link', 'room');
});

test('renders an explicitly authored MSC4550 room event permalink as a channel link', async () => {
  const url =
    'https://matrix.to/#/%23general%3Asable.moe/%24gM49XZzifAGMXXiossf5RM7J-bkDgaw6rluT0Q2du3Q';
  render(FormattedBody, {
    props: {
      html: `<a href="${url}" data-org.matrix.msc4550.link="">${url}</a>`,
    },
  });
  await tick();

  const anchor = screen.getByRole('link', { name: '#general:sable.moe' });
  expect(anchor).toHaveAttribute('data-matrix-link', 'event');
  expect(anchor.querySelector('.link-chip-icon')).toBeInTheDocument();
});

test('resolves a room permalink name through its via server', async () => {
  core.rpc.rooms.preview.mockResolvedValue({ name: 'Sable' } as RoomPreviewView);
  const url = 'https://matrix.to/#/!6DYBIzUfDoKmqk53wyRqcod2G7LTcR9fEm9XBfaenNI?via=sable.moe';
  render(FormattedBody, {
    props: { html: `<a href="${url}">${url}</a>` },
  });

  expect(await screen.findByRole('link', { name: '#Sable' })).toBeInTheDocument();
  expect(core.rpc.rooms.preview).toHaveBeenCalledWith({
    address: '!6DYBIzUfDoKmqk53wyRqcod2G7LTcR9fEm9XBfaenNI',
    via: ['sable.moe'],
  });
});

test('uses the local room-list name before requesting a preview', async () => {
  roomList.rooms = [
    {
      room_id: '!6DYBIzUfDoKmqk53wyRqcod2G7LTcR9fEm9XBfaenNI',
      canonical_alias: null,
      name: 'Sable',
    },
  ];
  const url = 'https://matrix.to/#/!6DYBIzUfDoKmqk53wyRqcod2G7LTcR9fEm9XBfaenNI?via=sable.moe';
  render(FormattedBody, {
    props: { html: `<a href="${url}">${url}</a>` },
  });

  expect(await screen.findByRole('link', { name: '#Sable' })).toBeInTheDocument();
  expect(core.rpc.rooms.preview).not.toHaveBeenCalled();
});

test('sends external links to a new tab instead of the handler', async () => {
  const onMatrixLink = vi.fn();
  render(FormattedBodyHarness, {
    props: { html: '<a href="https://example.org/">Link</a>', entries: [], onMatrixLink },
  });
  await tick();

  const anchor = screen.getByRole('link', { name: 'Link' });
  expect(anchor).toHaveAttribute('target', '_blank');
  expect(anchor).toHaveAttribute('rel', 'noopener noreferrer');
  expect(anchor).not.toHaveAttribute('data-matrix-link');
  await user.click(anchor);
  expect(onMatrixLink).not.toHaveBeenCalled();
});

// The colour is named rather than hex so check-theme-tokens does not read it as
// an undeclared literal.
test('applies Matrix colours and keeps spoilers hidden until asked', async () => {
  render(FormattedBody, {
    props: {
      html: '<span data-mx-color="teal">teal</span><span data-mx-spoiler="">secret</span>',
    },
  });
  await tick();

  expect(screen.getByText('teal').style.color).toBe('teal');
  const spoiler = screen.getByRole('button', { name: 'secret' });
  expect(spoiler.ariaPressed).toBe('true');

  await user.click(spoiler);
  expect(spoiler.ariaPressed).toBe('false');
});

test.each(['click', 'keyboard'] as const)(
  'a formatted spoiler reveals together by %s and leaves the next spoiler hidden',
  async (input) => {
    const { formatted_body: html } = markdownToContent(
      '||this is a *huge* spoiler|| and ||another||',
      [],
      'matrix.to'
    );
    render(FormattedBody, { html: html ?? '' });
    await tick();

    expect(document.querySelectorAll('[data-mx-spoiler]')).toHaveLength(2);
    const spoiler = screen.getByRole('button', { name: 'this is a huge spoiler' });
    expect(spoiler.ariaPressed).toBe('true');
    if (input === 'click') await user.click(screen.getByText('huge'));
    else {
      spoiler.focus();
      await user.keyboard('{Enter}');
    }

    expect(spoiler.ariaPressed).toBe('false');
    expect(screen.getByRole('button', { name: 'another' }).ariaPressed).toBe('true');
  }
);

test('inline image hiding is local and leaves custom emotes alone', async () => {
  core.fetchMedia.mockResolvedValue(new Uint8Array(new ArrayBuffer()));
  render(FormattedBody, {
    html: '<img src="mxc://example.org/local-photo" alt="Photo"><img data-mx-emoticon="" src="mxc://example.org/local-emote" alt=":party:">',
  });
  await tick();
  await user.click(screen.getByRole('button', { name: 'Hide image' }));
  expect(document.querySelector('.inline-image')).toHaveClass('spoilered');
  expect(screen.queryByRole('img', { name: 'Photo' })).not.toBeInTheDocument();
  expect(screen.getByRole('img', { name: ':party:' }).closest('.inline-image')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Reveal image' }));
  expect(screen.getByRole('img', { name: 'Photo' })).toBeInTheDocument();
});

test.each([
  '<span data-mx-spoiler="Ending"><img src="mxc://example.org/ending" alt="Secret ending"></span>',
  '<a href="https://example.org/photo">Before <span data-mx-spoiler="Ending"><img src="mxc://example.org/ending" alt="Secret ending"></span> after</a>',
])(
  'an image-only inline spoiler has a crossed-eye control and a private label: %s',
  async (html) => {
    core.fetchMedia.mockResolvedValue(new Uint8Array(new ArrayBuffer()));
    render(FormattedBody, {
      html,
    });
    await tick();
    const reveal = screen.getByRole('button', { name: 'Reveal image' });
    expect(reveal).toHaveAccessibleDescription('Ending');
    expect(document.querySelector('.inline-image')).toHaveClass('spoilered');
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    reveal.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('img', { name: 'Secret ending' })).toBeInTheDocument();
  }
);

test.each([
  '<a href="https://example.org/photo"><img src="mxc://example.org/photo" alt="Photo"></a>',
  '<a href="https://example.org/photo">Before <img src="mxc://example.org/photo" alt="Photo"> after</a>',
  '<a href="https://example.org/photo">Before <img src="mxc://example.org/photo" alt="Photo"></a>',
  '<a href="https://example.org/photo"><img src="mxc://example.org/photo" alt="Photo"> after</a>',
])('inline linked images keep hide controls outside their links: %s', async (html) => {
  core.fetchMedia.mockResolvedValue(new Uint8Array([1]));
  const view = render(FormattedBody, { html });
  await tick();
  const hide = screen.getByRole('button', { name: 'Hide image' });
  expect(hide.closest('a')).toBeNull();
  expect([...document.querySelectorAll('a')].every((anchor) => anchor.hasChildNodes())).toBe(true);
  expect(screen.getByRole('img', { name: 'Photo' }).closest('a')).toHaveAttribute(
    'href',
    'https://example.org/photo'
  );
  await user.click(hide);
  expect(document.querySelector('.inline-image')).toHaveClass('spoilered');
  await view.rerender({ html: '<p>Replacement message</p>' });
  expect(screen.queryByRole('button', { name: 'Reveal image' })).not.toBeInTheDocument();
  expect(screen.getByText('Replacement message')).toBeInTheDocument();
});

test('every image in an inline spoiler starts hidden and reveals independently', async () => {
  core.fetchMedia.mockResolvedValue(new Uint8Array([1]));
  render(FormattedBody, {
    html: '<span data-mx-spoiler="Ending"><img src="mxc://example.org/one" alt="First secret"><img src="mxc://example.org/two" alt="Second secret"></span>',
  });
  await tick();
  const controls = screen.getAllByRole('button', { name: 'Reveal image' });
  expect(controls).toHaveLength(2);
  expect(screen.queryByRole('img')).not.toBeInTheDocument();
  await user.click(controls[0]);
  expect(screen.getByRole('img', { name: 'First secret' })).toBeInTheDocument();
  expect(screen.queryByRole('img', { name: 'Second secret' })).not.toBeInTheDocument();
});

test('resolves an mxc emoticon through the core media command', async () => {
  core.fetchMedia.mockResolvedValue(new Uint8Array(new ArrayBuffer(1)));
  render(FormattedBody, {
    props: {
      html: '<img src="mxc://example.org/emoji" alt="party" data-mx-emoticon="">',
    },
  });
  await tick();
  await vi.waitFor(() => {
    expect(screen.getByRole('img', { name: 'party' })).toHaveAttribute(
      'src',
      expect.stringMatching(/^blob:/)
    );
  });

  expect(core.fetchMedia).toHaveBeenCalledWith('mxc://example.org/emoji', 0, 0);
});

async function paintedEmote(
  source: string
): Promise<{ image: HTMLImageElement; instance: RenderResult<typeof FormattedBody> }> {
  mockStillFrames(URL.createObjectURL.bind(URL));
  core.fetchMedia.mockResolvedValue(new Uint8Array(new ArrayBuffer(1)));
  const instance = render(FormattedBody, {
    props: { html: `<img src="${source}" alt="party" data-mx-emoticon="">` },
  });
  await vi.waitFor(() => {
    expect(screen.getByRole('img', { name: 'party' })).toHaveAttribute(
      'src',
      expect.stringMatching(/^blob:/)
    );
  });
  const image = screen.getByRole<HTMLImageElement>('img', { name: 'party' });
  Object.defineProperty(image, 'complete', { value: true });
  Object.defineProperty(image, 'naturalWidth', { value: 32 });
  Object.defineProperty(image, 'naturalHeight', { value: 32 });
  return { image, instance };
}

test('holds inline emotes still while the window is inactive', async () => {
  preferences.pauseAnimationsWhenInactive = true;
  let focused = true;
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focused);
  const { image } = await paintedEmote('mxc://example.org/held-emote');
  const animated = image.src;
  image.dispatchEvent(new Event('load'));
  expect(image.src).toBe(animated);

  focused = false;
  window.dispatchEvent(new Event('blur'));
  await vi.waitFor(() => {
    expect(image.src).toBe(STILL);
  });

  focused = true;
  window.dispatchEvent(new Event('focus'));
  await tick();
  expect(image.src).toBe(animated);
});

test('falls back to the shortcode once an emoticon has run out of retries', async () => {
  vi.useFakeTimers();
  core.fetchMedia.mockRejectedValue(new Error('media unavailable'));
  const instance = render(FormattedBody, {
    props: {
      html: '<img src="mxc://example.org/gone" alt="party" data-mx-emoticon="">',
    },
  });
  await vi.advanceTimersByTimeAsync(0);

  expect(core.fetchMedia).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('img', { name: 'party' })).toBeInTheDocument();

  await vi.advanceTimersByTimeAsync(2000);
  expect(core.fetchMedia).toHaveBeenCalledTimes(2);

  await vi.advanceTimersByTimeAsync(4000);

  expect(core.fetchMedia).toHaveBeenCalledTimes(3);
  expect(screen.queryByRole('img')).not.toBeInTheDocument();
  expect(screen.getByText(/:party:/)).toBeInTheDocument();
  instance.unmount();
});

test('replaces external images and unsupported sources with fallback text', async () => {
  render(FormattedBody, {
    props: {
      html:
        '<img src="https://example.org/badge.png" alt="no-ai">' +
        '<img src="cid:attached" alt="party" data-mx-emoticon="">',
    },
  });
  await tick();

  expect(screen.queryByRole('img')).not.toBeInTheDocument();
  expect(screen.getByText(/no-ai/)).toBeInTheDocument();
  expect(core.fetchMedia).not.toHaveBeenCalled();
  expect(screen.getByText(/:party:/)).toBeInTheDocument();
});

test('a code block drops the newline the fence left at its end', async () => {
  render(FormattedBody, {
    props: { html: '<pre><code>one\ntwo\n</code></pre>' },
  });
  await tick();

  expect(document.querySelector('pre code')?.textContent).toBe('one\ntwo');
});

test('a long block starts collapsed and expands on demand', async () => {
  const lines = Array.from({ length: 40 }, (_, index) => `line ${String(index)}`).join('\n');
  render(FormattedBody, {
    props: { html: `<pre><code>${lines}</code></pre>` },
  });
  await tick();

  const block = document.querySelector('.code-block');
  expect(block).toHaveAttribute('data-collapsed');

  await user.click(screen.getByRole('button', { name: 'Expand' }));

  expect(block).not.toHaveAttribute('data-collapsed');
  expect(screen.getByRole('button', { name: 'Collapse' })).toBeInTheDocument();
});

test('multiline code can toggle wrapping and line numbers and copy its source', async () => {
  const source = 'let a = 1;\n\nlet b = 2;';
  const { container } = render(FormattedBody, {
    props: { html: '<pre><code class="language-text">' + source + '</code></pre>' },
  });
  await tick();

  const block = container.querySelector('.code-block');
  const wrap = screen.getByRole('button', { name: 'Wrap' });
  expect(block).not.toHaveAttribute('data-wrapped');
  await user.click(wrap);
  expect(block).toHaveAttribute('data-wrapped');
  expect(wrap).toHaveAttribute('aria-pressed', 'true');

  const lines = screen.getByRole('button', { name: 'Line numbers' });
  expect(block).toHaveAttribute('data-line-numbers');
  await user.click(screen.getByRole('button', { name: 'Copy' }));
  expect(copyText).toHaveBeenCalledWith(source);
  expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();

  await user.click(lines);
  expect(block).not.toHaveAttribute('data-line-numbers');
  expect(lines).toHaveAttribute('aria-pressed', 'false');
});

test('an unhighlightable language leaves the escaped source intact', async () => {
  const highlighter = await import('#lib/ui/code-highlight.js');
  const highlight = vi.spyOn(highlighter, 'highlightCode');
  render(FormattedBody, {
    props: {
      html: '<pre><code class="language-notalanguage">&lt;script&gt;alert(1)&lt;/script&gt;</code></pre>',
    },
  });
  await vi.waitFor(() => {
    expect(highlight).toHaveBeenCalled();
  });
  await highlight.mock.results[0]?.value;
  await tick();

  const code = document.querySelector('pre code');
  expect(code?.textContent).toBe('<script>alert(1)</script>');
  expect(code?.querySelector('script')).toBeNull();
});

test('keeps a matrix link out of the app when nothing handles it', async () => {
  render(FormattedBody, {
    props: { html: '<a href="https://matrix.to/#/@ana:example.org">Ana</a>' },
  });
  await tick();

  const anchor = screen.getByRole('link', { name: '@ana' });
  expect(anchor).toHaveAttribute('data-matrix-link', 'user');
  expect(anchor).toHaveAttribute('target', '_blank');
  expect(anchor).toHaveAttribute('rel', 'noopener noreferrer');
});

test('keyboard focus on a linked abbreviation shows its definition', async () => {
  render(FormattedBodyHarness, {
    props: {
      html: '<p>a foss build</p>',
      entries: [
        {
          term: 'FOSS',
          definition: 'Free and open source software',
          cased: false,
          link: 'https://fsfe.org',
        },
      ],
    },
  });
  await screen.findByRole('link', { name: 'foss' });

  await user.tab();
  expect(document.activeElement).toBe(screen.getByRole('link', { name: 'foss' }));

  await vi.waitFor(() => {
    expect(document.querySelector('.tooltip')?.textContent.trim()).toBe(
      'Free and open source software'
    );
  });
});

test.each([
  ['https://example.com/a', 'click here', 'https://example.com/a'],
  ['https://matrix.to/#/%23elsewhere:example.org', 'click here', '#elsewhere:example.org'],
  ['matrix:u/alice:example.org', '@alice', '@alice:example.org'],
  ['https://link.sable.moe/#/!room:example.org/$event', 'click here', '!room:example.org/$event'],
])('shows the actual destination of %s on hover', async (href, label, destination) => {
  render(FormattedBodyHarness, {
    props: { html: `<p><a href="${href}"><strong>click here</strong></a></p>`, entries: [] },
  });
  await tick();

  await user.hover(screen.getByRole('link', { name: label }));

  await vi.waitFor(() => {
    expect(document.querySelector('.tooltip')?.textContent.trim()).toBe(destination);
  });
});

test.each([
  ['https://example.com/a', 'https://example.com/a'],
  ['matrix:roomid/room:example.org/e/event', '!room:example.org/$event'],
])('shows the destination of %s on keyboard focus', async (href, destination) => {
  render(FormattedBodyHarness, {
    props: { html: `<p><a href="${href}">click here</a></p>`, entries: [] },
  });
  await tick();

  await user.tab();

  await vi.waitFor(() => {
    expect(document.querySelector('.tooltip')?.textContent.trim()).toBe(destination);
  });
});

test('does not show a Matrix destination through a concealed spoiler', async () => {
  render(FormattedBodyHarness, {
    props: {
      html: '<span data-mx-spoiler><a href="matrix:r/secret:example.org">Room</a></span>',
      entries: [],
    },
  });
  await tick();

  await user.hover(screen.getByRole('link', { name: 'Room' }));
  await tick();

  expect(document.querySelector('.tooltip')).not.toBeInTheDocument();
});

const TIME = '<time datetime="1970-01-01T00:00:00Z">1 Jan 1970, 00:00 (UTC)</time>';

async function settle(): Promise<void> {
  await tick();
  await Promise.resolve();
}

test('the sender zone reaches a time chip without rebuilding the body', async () => {
  const props = $state({
    html: `<p>${TIME} <span data-mx-spoiler="">secret</span></p>`,
    entries: [],
    senderTimezone: null as string | null,
  });
  render(FormattedBodyHarness, { props });
  await settle();

  const chip = document.querySelector<HTMLButtonElement>('.time-chip');
  if (!chip) throw new Error('time chip missing');
  const spoiler = screen.getByRole('button', { name: 'secret' });
  await user.click(spoiler);
  expect(spoiler.ariaPressed).toBe('false');
  expect(chip.ariaLabel).not.toContain('Asia/Tokyo');

  await user.hover(chip);
  await settle();
  expect(document.querySelector('.tooltip')?.textContent).toContain('UTC');

  props.senderTimezone = 'Asia/Tokyo';
  await settle();

  expect(document.querySelector('.time-chip')).toBe(chip);
  expect(spoiler.ariaPressed).toBe('false');
  expect(chip.ariaLabel).toBe(formatMessageTimestamp(0));
  expect(document.querySelector('.tooltip')?.textContent).toContain('Asia/Tokyo');
});

test('a time chip inside a hidden spoiler reveals it instead of its time', async () => {
  render(FormattedBodyHarness, {
    props: { html: `<span data-mx-spoiler="">${TIME}</span>`, entries: [] },
  });
  await settle();

  const chip = document.querySelector<HTMLElement>('.time-chip');
  const spoiler = document.querySelector<HTMLElement>('[data-mx-spoiler]');
  if (!chip || !spoiler) throw new Error('spoilered time chip missing');
  await user.hover(chip);
  await user.click(chip);
  await settle();

  expect(spoiler.ariaPressed).toBe('false');
  expect(document.querySelector('.tooltip')).not.toBeInTheDocument();

  await user.unhover(chip);
  await user.hover(chip);
  await settle();
  expect(document.querySelector('.tooltip')).not.toBeNull();
});

test('a time inside a link stays part of the link', async () => {
  render(FormattedBody, {
    props: { html: `<a href="https://example.org/">${TIME}</a>` },
  });
  await tick();

  const chip = link().querySelector<HTMLElement>('.time-chip');
  if (!chip) throw new Error('time chip missing');
  expect(chip.tagName).toBe('SPAN');
  expect(screen.queryByRole('button')).not.toBeInTheDocument();

  expect(await fireEvent.click(chip)).toBe(true);
});

test('a bare event link names the room and quotes the message, with an icon', async () => {
  roomList.rooms = [{ room_id: '!room:example.org', canonical_alias: null, name: 'Design' }];
  timeline.eventItems.mockResolvedValue([
    { content: { kind: 'message', body: `ship it\n${'x'.repeat(100)}`, html: null } },
  ]);
  const url = 'https://matrix.to/#/!room:example.org/$event';
  render(FormattedBody, {
    props: { html: `<a href="${url}">${url}</a>` },
  });

  const anchor = link();
  await vi.waitFor(() => {
    expect(anchor.textContent).toMatch(/^#Design: ship it x+…$/);
  });
  expect(anchor.textContent).toHaveLength('#Design: '.length + 72);
  expect(anchor.querySelector('.link-chip-icon svg')).toBeInTheDocument();
  expect(timeline.eventItems).toHaveBeenCalledWith({
    room_id: '!room:example.org',
    event_ids: ['$event'],
  });
});

test.each([
  ['flags', '🇫🇷', 15],
  ['ZWJ families', '👩\u200d👩\u200d👧\u200d👦', 5],
])('an event link quote never splits %s before its ellipsis', async (_, emoji, kept) => {
  roomList.rooms = [{ room_id: '!room:example.org', canonical_alias: null, name: 'Design' }];
  timeline.eventItems.mockResolvedValue([
    { content: { kind: 'message', body: `ship it ${emoji.repeat(20)}`, html: null } },
  ]);
  const url = 'https://matrix.to/#/!room:example.org/$event';
  render(FormattedBody, {
    props: { html: `<a href="${url}">${url}</a>` },
  });

  const anchor = link();
  await vi.waitFor(() => {
    expect(anchor.textContent).toBe(`#Design: ship it ${emoji.repeat(kept)}…`);
  });
});

test('inline images wait behind a prompt where the media preview setting says so (MSC4278)', async () => {
  core.fetchMedia.mockResolvedValue(new Uint8Array([1]));
  mediaPreviewSettings.global = { media_previews: 'off' };
  render(FormattedBodyMediaHarness, {
    props: {
      html:
        '<img src="mxc://example.org/cat" alt="cat">' +
        '<img data-mx-emoticon="" src="mxc://example.org/party" alt="party">',
      joinRule: 'invite',
    },
  });
  await tick();

  const cat = document.querySelector<HTMLImageElement>('img[alt="cat"]');
  expect(cat).not.toHaveAttribute('src');
  expect(cat).not.toBeVisible();
  expect(screen.queryByRole('button', { name: 'Hide image' })).not.toBeInTheDocument();
  expect(screen.getByText(':party:')).toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: 'Show images' }));

  await vi.waitFor(() => {
    expect(cat).toHaveAttribute('src', expect.stringMatching(/^blob:/));
  });
  expect(cat).toBeVisible();
  expect(screen.getByRole('button', { name: 'Hide image' })).toBeInTheDocument();
  expect(screen.queryByText(':party:')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Show images' })).not.toBeInTheDocument();
});

test.each([
  ['a block with no language', '<pre><code>const a = 1;</code></pre>'],
  [
    'a block over the size limit',
    `<pre><code class="language-js">${'a'.repeat(20_001)}</code></pre>`,
  ],
])('%s is left unhighlighted', async (_name, html) => {
  const highlighter = await import('#lib/ui/code-highlight.js');
  const highlight = vi.spyOn(highlighter, 'highlightCode');
  render(FormattedBody, { props: { html } });
  await vi.dynamicImportSettled();
  await tick();

  expect(highlight).not.toHaveBeenCalled();
  expect(document.querySelector('pre code')?.querySelector('span')).toBeNull();
});

test('labels a matrix: URI user mention with the member name', async () => {
  render(FormattedBody, { props: { html: '<a href="matrix:u/casey:example.org">hello</a>' } });
  await tick();

  expect(screen.getByRole('link', { name: '@casey' })).toHaveAttribute('data-matrix-link', 'user');
});

test('a Matrix chat URI opens the confirmation route without a room callback', async () => {
  render(FormattedBody, {
    props: { html: '<a href="matrix:u/alice:example.org?action=chat">Chat</a>' },
  });
  await tick();
  await user.click(screen.getByRole('link'));
  expect(goto).toHaveBeenCalledWith('/to/%40alice%3Aexample.org?action=chat');
});

test('Matrix URI callbacks retain actions, routing and encoded IDs on the anchor', async () => {
  const onMatrixLink = vi.fn<(link: MatrixLink, anchor: HTMLAnchorElement) => void>();
  render(FormattedBody, {
    props: {
      html: '<a href="matrix:roomid/a%2Fb?via=example.org&amp;action=join#reserved">Join</a>',
      onMatrixLink,
    },
  });
  await tick();
  await user.click(screen.getByRole('link'));
  expect(onMatrixLink).toHaveBeenCalledWith(
    { kind: 'room', room_id: '!a/b' },
    expect.any(HTMLAnchorElement)
  );
  expect(onMatrixLink.mock.calls[0]?.[1].href).toBe(
    'matrix:roomid/a%2Fb?via=example.org&action=join#reserved'
  );
});
