// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { tick } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';

import type { TimelineItemContentView, TimelineItemView } from '#src/generated/protocol';

vi.mock('#lib/core/context.js');

import { core } from '#lib/core/__mocks__/context.js';

core.fetchMedia.mockResolvedValue(new Uint8Array(new ArrayBuffer(1)));

vi.mock('#lib/rooms/room-list.svelte.js', () => ({
  useRoomList: () => ({ rooms: [] }),
}));
vi.mock('pdfjs-dist/legacy/build/pdf.mjs', () => ({
  GlobalWorkerOptions: {},
  getDocument: () => ({ promise: new Promise(() => {}), destroy: () => Promise.resolve() }),
}));

import { setPreference } from '#lib/settings/preferences.svelte.js';

import MessageBody from './MessageBody.svelte';
import MessageBodyMediaHarness from './MessageBodyMediaHarness.test.svelte';
import { mediaPreviewSettings } from '#lib/settings/media-previews.svelte.js';
import { withRowFields } from '#lib/features/room/timeline/row-fixtures.js';
import { onTestFinished } from 'vitest';

afterEach(() => {
  vi.useRealTimers();
  mediaPreviewSettings.global = {};
  setPreference('captionPosition', 'below');
  core.media.fetchMedia.mockClear();
});

function item(content: TimelineItemContentView): TimelineItemView {
  return withRowFields({
    id: 'item',
    event_id: '$item',
    transaction_id: null,
    send_state: null,
    sender: '@alice:example.org',
    sender_name: 'Alice',
    sender_avatar: null,
    timestamp: 0,
    content,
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
  });
}

function attachment(kind: 'image' | 'video' | 'audio' | 'file'): TimelineItemContentView {
  const html =
    '<a href="https://matrix.to/#/@ana:example.org">Ana</a> <img src="mxc://example.org/party" alt="party" data-mx-emoticon>';
  const base = {
    filename: 'media.bin',
    caption: 'caption',
    html,
    edited: false,
    source: 'mxc://example.org/media',
    external_url: null,
    mime: null,
  };

  switch (kind) {
    case 'image':
      return {
        ...base,
        kind,
        filename: 'photo.png',
        width: null,
        height: null,
        size: null,
        blurhash: null,
        thumbnail: null,
        spoiler: null,
        alt: null,
        animated: null,
      };
    case 'video':
      return {
        ...base,
        kind,
        width: null,
        height: null,
        blurhash: null,
        thumbnail: null,
        spoiler: null,
        playback: null,
      };
    case 'audio':
      return { ...base, kind, duration_ms: null, waveform: null, voice: false, metadata: null };
    case 'file':
      return { ...base, kind, size: null };
  }
}

test('opens the selected gallery image', async () => {
  const onOpenMedia = vi.fn();
  render(MessageBody, {
    props: {
      item: item({
        kind: 'gallery',
        body: 'Weekend',
        html: '<p>Weekend</p>',
        items: [
          {
            kind: 'image',
            filename: 'one.png',
            caption: null,
            source: 'mxc://example.org/one',
            mime: 'image/png',
            width: 100,
            height: 100,
            size: null,
            blurhash: null,
            thumbnail: null,
            spoiler: null,
            alt: null,
          },
          {
            kind: 'image',
            filename: 'two.png',
            caption: null,
            source: 'mxc://example.org/two',
            mime: 'image/png',
            width: 100,
            height: 100,
            size: null,
            blurhash: null,
            thumbnail: null,
            spoiler: null,
            alt: null,
          },
        ],
      }),
      canRedactOthers: false,
      onOpenMedia,
    },
  });
  await tick();

  expect(document.querySelector('.gallery')).toBeInTheDocument();
  expect(screen.getByText('Weekend')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Open two.png' }));

  expect(onOpenMedia).toHaveBeenCalledWith('$item:gallery:1');
});

test('hides a spoilered gallery item until it is revealed', async () => {
  render(MessageBody, {
    props: {
      item: item({
        kind: 'gallery',
        body: '',
        html: '',
        items: ['one', 'two'].map((name) => ({
          kind: 'image' as const,
          filename: `${name}.png`,
          caption: null,
          source: `mxc://example.org/${name}`,
          mime: 'image/png',
          width: 100,
          height: 100,
          size: null,
          blurhash: null,
          thumbnail: null,
          spoiler: name === 'two' ? 'sunburn' : null,
          alt: null,
        })),
      }),
      canRedactOthers: false,
    },
  });
  await tick();

  expect(screen.getAllByRole('button', { name: /^Open / })).toHaveLength(1);

  await userEvent.click(screen.getByRole('button', { name: 'Reveal two.png' }));

  expect(screen.getAllByRole('button', { name: /^Open / })).toHaveLength(2);
});

test('an image is named by its description and shows it only on request', async () => {
  const props = {
    item: item({
      ...attachment('image'),
      alt: 'A cat asleep on a keyboard',
    } as TimelineItemContentView),
    canRedactOthers: false,
  };
  const view = render(MessageBody, { props });

  expect(
    await screen.findByRole('button', { name: 'Open A cat asleep on a keyboard' })
  ).toBeInTheDocument();
  expect(document.querySelector('p.body')).not.toBeInTheDocument();
  view.unmount();

  setPreference('alwaysShowAltText', true);
  onTestFinished(() => {
    setPreference('alwaysShowAltText', false);
  });
  render(MessageBody, { props });
  await tick();

  expect(document.querySelector('p.body')).toHaveTextContent('A cat asleep on a keyboard');
});

test.each(['image', 'video', 'audio', 'file'] as const)(
  'renders a plain caption under a %s attachment',
  async (kind) => {
    const content = { ...attachment(kind), html: null } as TimelineItemContentView;
    render(MessageBody, { item: item(content), canRedactOthers: false });
    await tick();

    expect(screen.getByText('caption')).toHaveClass('body');
  }
);

test.each(['image', 'video', 'audio', 'file'] as const)(
  'never reads a %s filename as a caption',
  async (kind) => {
    const content = { ...attachment(kind), html: null, caption: null } as TimelineItemContentView;
    render(MessageBody, { item: item(content), canRedactOthers: false });
    await tick();

    expect(document.querySelector('.body')).not.toBeInTheDocument();
  }
);

test.each(['javascript:alert(document.domain)', 'data:text/html,unsafe', 'geo:invalid'])(
  'does not turn an invalid location into a navigable link: %s',
  async (geoUri) => {
    render(MessageBody, {
      props: {
        item: item({
          kind: 'location',
          body: 'Here',
          geo_uri: geoUri,
          latitude: null,
          longitude: null,
        }),
        canRedactOthers: false,
      },
    });
    await tick();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.getByText(/Here/)).toBeInTheDocument();
  }
);

test('opens a valid location using validated coordinates', async () => {
  render(MessageBody, {
    props: {
      item: item({
        kind: 'location',
        body: 'Here',
        geo_uri: 'geo:48.8,2.3',
        latitude: 48.8,
        longitude: 2.3,
      }),
      canRedactOthers: false,
    },
  });
  await tick();
  expect(screen.getByRole('link')).toHaveAttribute('href', 'geo:48.8,2.3');
});

test('hides video spoilers until revealed but keeps their captions', async () => {
  const content = { ...attachment('video'), spoiler: 'Ending' } as TimelineItemContentView;
  render(MessageBody, { item: item(content), canRedactOthers: false });
  await tick();
  expect(core.media.fetchMedia).not.toHaveBeenCalled();
  expect(document.querySelector('video')).not.toBeInTheDocument();
  expect(document.querySelector('.formatted-body')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: /Ending/ }));
  expect(document.querySelector('.formatted-body')).toBeInTheDocument();
});

test('blurs a spoilered image and lets it be revealed again', async () => {
  const onOpenMedia = vi.fn();
  const content = { ...attachment('image'), spoiler: 'Ending' } as TimelineItemContentView;
  render(MessageBody, { item: item(content), canRedactOthers: false, onOpenMedia });
  await tick();

  const media = document.querySelector('.spoilerable-media');
  expect(media).toHaveClass('spoilered');
  expect(document.querySelector('.media-image')).toBeInTheDocument();
  expect(document.querySelector('.formatted-body')).toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: 'Reveal photo.png' }));
  expect(media).not.toHaveClass('spoilered');
  expect(document.querySelector('.formatted-body')).toBeInTheDocument();
  expect(onOpenMedia).not.toHaveBeenCalled();

  await userEvent.click(screen.getByRole('button', { name: 'Open caption' }));
  expect(onOpenMedia).toHaveBeenCalledWith('$item');

  await userEvent.click(screen.getByRole('button', { name: 'Hide photo.png' }));
  expect(media).toHaveClass('spoilered');
});

test('lets an ordinary image be hidden locally', async () => {
  render(MessageBody, { item: item(attachment('image')), canRedactOthers: false });
  await tick();

  const media = document.querySelector('.spoilerable-media');
  expect(media).not.toHaveClass('spoilered');

  await userEvent.click(screen.getByRole('button', { name: 'Hide photo.png' }));
  expect(media).toHaveClass('spoilered');
  expect(screen.getByRole('button', { name: 'Reveal photo.png' })).toBeInTheDocument();
});

test('a recycled image does not inherit the previous image reveal state', async () => {
  const content = { ...attachment('image'), spoiler: 'Ending' } as TimelineItemContentView;
  const view = render(MessageBody, { item: item(content), canRedactOthers: false });
  await userEvent.click(screen.getByRole('button', { name: 'Reveal photo.png' }));

  const next = {
    ...content,
    source: 'mxc://example.org/another-spoiler',
  } as TimelineItemContentView;
  await view.rerender({ item: { ...item(next), id: 'next', event_id: '$next' } });

  expect(document.querySelector('.spoilerable-media')).toHaveClass('spoilered');
  expect(screen.getByRole('button', { name: 'Reveal photo.png' })).toBeInTheDocument();
});

test('live location expires without another SDK update and keeps its last known coordinates', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000);
  const instance = render(MessageBody, {
    props: {
      item: item({
        kind: 'live_location',
        body: 'Here',
        latitude: 48.8,
        longitude: 2.3,
        live: true,
        expires_at: 2_000,
        updated_at: 1_000,
      }),
      canRedactOthers: false,
    },
  });
  await tick();
  expect(screen.getByText(/Sharing live location/)).toBeInTheDocument();
  await vi.advanceTimersByTimeAsync(1_000);
  await tick();
  expect(screen.getByText(/Location sharing ended/)).toBeInTheDocument();
  expect(screen.getByRole('link')).toHaveAttribute('href', 'geo:48.8,2.3');
  instance.unmount();
});

test('a message a server pruned reads as not available rather than deleted', async () => {
  render(MessageBody, {
    item: item({
      kind: 'redacted',
      reason: null,
      redacted_by: null,
      redaction_id: null,
      pruned: true,
    }),
    canRedactOthers: false,
  });
  await tick();

  expect(screen.getByText('Message not available')).toBeInTheDocument();
});

test('a message deleted by someone else names them', async () => {
  render(MessageBody, {
    item: item({
      kind: 'redacted',
      reason: 'spam',
      redacted_by: null,
      redaction_id: null,
      pruned: false,
    }),
    canRedactOthers: false,
    redactedBy: '@mod:x',
  });
  await tick();

  expect(screen.getByText('Message deleted by @mod:x: spam')).toBeInTheDocument();
});

test.each(['image', 'file'] as const)('a hidden caption is not rendered for %s', async (kind) => {
  setPreference('captionPosition', 'hidden');
  render(MessageBody, { item: item(attachment(kind)), canRedactOthers: false });
  await tick();

  expect(screen.queryByText('caption')).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Ana' })).not.toBeInTheDocument();
});

test('media is held behind a prompt where the media preview setting says so (MSC4278)', async () => {
  mediaPreviewSettings.global = { media_previews: 'private' };
  const user = userEvent.setup();
  render(MessageBodyMediaHarness, {
    props: { item: item(attachment('image')), joinRule: 'public' },
  });

  await user.click(screen.getByRole('button', { name: 'Show media' }));

  expect(screen.queryByRole('button', { name: 'Show media' })).not.toBeInTheDocument();
});

test('a gallery caption stays visible while the gallery is held behind the prompt', () => {
  mediaPreviewSettings.global = { media_previews: 'private' };
  render(MessageBodyMediaHarness, {
    props: {
      item: item({
        kind: 'gallery',
        body: 'Ana',
        html: '<a href="https://matrix.to/#/@ana:example.org">Ana</a>',
        items: [],
      }),
      joinRule: 'public',
    },
  });

  expect(screen.getByRole('button', { name: 'Show media' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: '@ana' })).toBeInTheDocument();
});
