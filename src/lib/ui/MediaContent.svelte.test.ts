// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { tick } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';

vi.mock('#lib/core/context.js');

import { core } from '#lib/core/__mocks__/context.js';
vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));
vi.mock('pdfjs-dist/legacy/build/pdf.mjs', () => ({
  GlobalWorkerOptions: {},
  getDocument: () => ({ promise: new Promise(() => {}), destroy: () => Promise.resolve() }),
}));

vi.mock('#lib/platform/files.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#lib/platform/files.js')>()),
  savesNatively: vi.fn(() => false),
}));

import { savesNatively } from '#lib/platform/files.js';
import MediaContent from './MediaContent.svelte';

afterEach(() => {
  core.fetchMedia.mockReset();
  vi.mocked(savesNatively).mockReturnValue(false);
});

async function settle(): Promise<void> {
  await tick();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await tick();
}

test.each([
  { kind: 'video' as const, selector: 'video', width: 1920, height: 1080, start: /^Play / },
  { kind: 'audio' as const, selector: '.audio-container', width: null, height: null, start: null },
  {
    kind: 'file' as const,
    selector: 'a[download="report.pdf"]',
    width: null,
    height: null,
    start: /^Download/,
  },
])(
  'renders a $kind attachment from the original media',
  async ({ kind, selector, width, height, start }) => {
    core.fetchMedia.mockResolvedValue(new Uint8Array(new ArrayBuffer()));
    render(MediaContent, {
      props: {
        kind,
        source: `mxc://example.org/${kind}`,
        mime: `${kind}/*`,
        filename: 'report.pdf',
        width,
        height,
      },
    });

    await settle();
    if (start !== null) {
      expect(core.fetchMedia).not.toHaveBeenCalled();
      await userEvent.click(screen.getByRole('button', { name: start }));
      await settle();
    }

    expect(core.fetchMedia).toHaveBeenCalledWith(`mxc://example.org/${kind}`, 0, 0);
    expect(document.querySelector(selector)).not.toBeNull();
    if (kind === 'video') {
      expect(document.querySelector('video')?.getAttribute('width')).toBe('1920');
      expect(document.querySelector('video')?.getAttribute('height')).toBe('1080');
    }
  }
);

test('offers a PDF as a file plus a preview that opens the viewer', async () => {
  const onOpen = vi.fn();
  core.fetchMedia.mockResolvedValue(new Uint8Array(new ArrayBuffer()));
  render(MediaContent, {
    props: {
      kind: 'file',
      source: 'mxc://example.org/pdf',
      mime: 'application/pdf',
      filename: 'report.pdf',
      onOpen,
    },
  });

  await settle();

  expect(document.querySelector('.pdf-viewer')).not.toBeInTheDocument();
  expect(document.querySelector('a[download="report.pdf"]')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Open report.pdf' }));
  expect(onOpen).toHaveBeenCalledTimes(1);
});

test('previews a readable text attachment and leaves an opaque one alone', async () => {
  core.fetchMedia.mockResolvedValue(new Uint8Array(new ArrayBuffer()));
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('{ "hello": "world" }')))
  );

  const previewed = render(MediaContent, {
    props: {
      kind: 'file',
      source: 'mxc://example.org/json',
      mime: 'application/json',
      filename: 'payload.json',
    },
  });

  await settle();

  await settle();

  expect(screen.getByRole('button', { name: 'Open payload.json' })).toHaveTextContent('"hello"');
  previewed.unmount();

  render(MediaContent, {
    props: {
      kind: 'file',
      source: 'mxc://example.org/zip',
      mime: 'application/zip',
      filename: 'archive.zip',
    },
  });

  await settle();

  expect(screen.queryByRole('button', { name: 'Open archive.zip' })).not.toBeInTheDocument();
  vi.unstubAllGlobals();
});

test('labels unavailable attachments', async () => {
  core.fetchMedia
    .mockRejectedValueOnce(new Error('media unavailable'))
    .mockResolvedValueOnce(new Uint8Array(new ArrayBuffer()));
  render(MediaContent, {
    props: {
      kind: 'file',
      source: 'mxc://example.org/unavailable-file',
      mime: 'application/pdf',
      filename: 'report.pdf',
    },
  });

  await settle();

  expect(screen.getByText(/report\.pdf: Media unavailable/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: /Retry/ }));
  await settle();

  expect(core.fetchMedia).toHaveBeenCalledTimes(2);
  expect(screen.queryByText(/Media unavailable/)).not.toBeInTheDocument();
});

test('a video shows its thumbnail and waits for play before fetching', async () => {
  render(MediaContent, {
    props: {
      kind: 'video',
      source: 'mxc://example.org/waiting-video',
      thumbnail: 'mxc://example.org/waiting-poster',
      mime: 'video/mp4',
      filename: 'clip.mp4',
      width: 1920,
      height: 1080,
    },
  });

  await settle();

  expect(core.fetchMedia).toHaveBeenCalledTimes(1);
  expect(core.fetchMedia).toHaveBeenCalledWith('mxc://example.org/waiting-poster', 800, 600);
  expect(document.querySelector('.media-poster')).not.toBeNull();
});

test('a video the platform cannot decode offers a download instead', async () => {
  core.fetchMedia.mockResolvedValue(new Uint8Array(new ArrayBuffer()));
  render(MediaContent, {
    props: {
      kind: 'video',
      source: 'mxc://example.org/hevc',
      mime: 'video/mp4',
      filename: 'clip.mp4',
    },
  });

  await settle();
  await userEvent.click(screen.getByRole('button', { name: /^Play / }));
  await settle();

  const load = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  for (let attempt = 0; attempt < 4; attempt += 1) {
    document.querySelector('video')?.dispatchEvent(new Event('error'));
    await settle();
  }
  load.mockRestore();

  expect(document.querySelector('video')).toBeNull();
  expect(screen.getByText(/can't be played on this device/)).toBeTruthy();
  expect(document.querySelector('a[download="clip.mp4"]')).not.toBeNull();
});
