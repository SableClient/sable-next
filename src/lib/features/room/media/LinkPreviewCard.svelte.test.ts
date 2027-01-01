// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { tick } from 'svelte';
import { afterEach, expect, onTestFinished, test, vi } from 'vitest';

import type { UrlPreviewView } from '#src/generated/protocol';

vi.mock('#lib/core/context.js');
vi.mock('#lib/config/runtime-config.js', () => ({
  runtimeConfig: () =>
    Promise.resolve({
      embeds: { serviceUrl: 'https://embeds.test' },
      gifs: { klipyApiKey: null },
    }),
}));

import { core as baseCore } from '#lib/core/__mocks__/context.js';

const core = baseCore;
Object.assign(core.rpc.messages, {
  urlPreview:
    vi.fn<(params: { url: string; service: string | null }) => Promise<UrlPreviewView | null>>(),
});

import LinkPreviewCard from './LinkPreviewCard.svelte';
import LinkPreviewCardMediaHarness from './LinkPreviewCardMediaHarness.test.svelte';

import { previewWhitelistEntry } from '#lib/rooms/link-preview.js';
import { mediaPreviewSettings } from '#lib/settings/media-previews.svelte.js';
import { preferences } from '#lib/settings/preferences.svelte.js';
import { mediaViewerState } from '#lib/ui/media/media-viewer-state.svelte.js';

function preview(overrides: Partial<UrlPreviewView> = {}): UrlPreviewView {
  return {
    url: 'https://example.org/a',
    title: 'Example',
    description: null,
    site_name: null,
    image: null,
    image_mime: null,
    image_width: null,
    image_height: null,
    video: null,
    theme_color: null,
    card: null,
    author_name: null,
    post: null,
    ...overrides,
  };
}

async function settle(): Promise<void> {
  await tick();
  await Promise.resolve();
  await tick();
  await Promise.resolve();
  await tick();
}

afterEach(() => {
  core.rpc.messages.urlPreview.mockReset();
  preferences.urlPreviews = false;
  preferences.encryptedUrlPreviews = false;
  preferences.clientEmbeds = false;
  preferences.encryptedClientEmbeds = false;
  preferences.autoplayGifs = true;
  preferences.compactEmbeds = false;
  mediaPreviewSettings.global = {};
  vi.restoreAllMocks();
  mediaViewerState.close();
});

test('renders the resolved preview as a link', async () => {
  preferences.urlPreviews = true;
  core.rpc.messages.urlPreview.mockResolvedValue(preview({ url: 'https://example.org/render' }));
  render(LinkPreviewCard, {
    url: 'https://example.org/render',
    encrypted: false,
  });

  await settle();

  const link = screen.getByRole('link', { name: /Example/ });
  expect(link).toHaveAttribute('href', 'https://example.org/render');
  expect(link.parentElement).toHaveClass('link-preview');
});

test('a second card for the same url does not re-request it', async () => {
  preferences.urlPreviews = true;
  core.rpc.messages.urlPreview.mockResolvedValue(preview({ url: 'https://example.org/cached' }));
  const first = render(LinkPreviewCard, {
    url: 'https://example.org/cached',
    encrypted: false,
  });
  await settle();
  first.unmount();

  render(LinkPreviewCard, {
    url: 'https://example.org/cached',
    encrypted: false,
  });
  await settle();

  expect(core.rpc.messages.urlPreview).toHaveBeenCalledTimes(1);
});

test('renders no bundled preview while url previews are disabled', () => {
  preferences.urlPreviews = false;
  render(LinkPreviewCard, {
    url: 'https://example.org/c',
    encrypted: false,
    bundled: preview({ url: 'https://example.org/c' }),
  });

  expect(screen.queryByRole('link')).not.toBeInTheDocument();
});

test.each([false, true])(
  'bundled previews render with encrypted server lookups=%s',
  async (server) => {
    preferences.urlPreviews = !server;
    preferences.encryptedUrlPreviews = server;
    render(LinkPreviewCard, {
      url: 'https://example.org/bundled-encrypted',
      encrypted: true,
      bundled: preview({ url: 'https://example.org/bundled-encrypted' }),
    });
    await tick();

    expect(screen.getByRole('link', { name: 'Example' })).toBeInTheDocument();
    expect(core.rpc.messages.urlPreview).not.toHaveBeenCalled();
  }
);

test('a whitelist-only preview fetches metadata', async () => {
  preferences.urlPreviews = true;
  const url = 'https://example.org/whitelisted';
  core.rpc.messages.urlPreview.mockResolvedValue(preview({ url }));
  render(LinkPreviewCard, { url, encrypted: false, bundled: previewWhitelistEntry(url) });
  await vi.waitFor(() => {
    expect(screen.getByRole('link', { name: 'Example' })).toBeInTheDocument();
  });
  expect(core.rpc.messages.urlPreview).toHaveBeenCalledWith({ url, service: null });
});

test('a whitelist-only preview in an encrypted room still requires consent', async () => {
  preferences.urlPreviews = true;
  const url = 'https://example.org/whitelisted-private';
  render(LinkPreviewCard, { url, encrypted: true, bundled: previewWhitelistEntry(url) });
  await tick();

  expect(core.rpc.messages.urlPreview).not.toHaveBeenCalled();
  expect(screen.queryByRole('link')).not.toBeInTheDocument();
});

test('does nothing while url previews are disabled', async () => {
  preferences.urlPreviews = false;
  core.rpc.messages.urlPreview.mockResolvedValue(preview());
  render(LinkPreviewCard, { url: 'https://example.org/c', encrypted: false });

  await settle();

  expect(core.rpc.messages.urlPreview).not.toHaveBeenCalled();
  expect(screen.queryByRole('link')).not.toBeInTheDocument();
});

test('an encrypted room needs its own consent, and an unknown one is treated as encrypted', async () => {
  preferences.urlPreviews = true;
  core.rpc.messages.urlPreview.mockResolvedValue(preview());
  const encrypted = render(LinkPreviewCard, {
    url: 'https://example.org/d',
    encrypted: true,
  });
  const unknown = render(LinkPreviewCard, {
    url: 'https://example.org/e',
    encrypted: null,
  });

  await settle();

  expect(core.rpc.messages.urlPreview).not.toHaveBeenCalled();
  encrypted.unmount();
  unknown.unmount();

  preferences.encryptedUrlPreviews = true;
  render(LinkPreviewCard, { url: 'https://example.org/f', encrypted: true });
  await settle();

  expect(core.rpc.messages.urlPreview).toHaveBeenCalledWith({
    url: 'https://example.org/f',
    service: null,
  });
});

test('client-side embeds alone preview without asking the homeserver', async () => {
  preferences.clientEmbeds = true;
  core.rpc.messages.urlPreview.mockResolvedValue(preview({ url: 'https://example.org/c1' }));
  render(LinkPreviewCard, { url: 'https://example.org/c1', encrypted: false });
  await settle();

  expect(core.rpc.messages.urlPreview).toHaveBeenCalledTimes(1);
  expect(core.rpc.messages.urlPreview).toHaveBeenCalledWith({
    url: 'https://example.org/c1',
    client: true,
    service: 'https://embeds.test',
    tunnel: true,
  });
  expect(screen.getByRole('link', { name: /Example/ })).toBeInTheDocument();
});

test('the homeserver is asked only when the client side has no answer', async () => {
  preferences.clientEmbeds = true;
  preferences.urlPreviews = true;
  core.rpc.messages.urlPreview.mockImplementation(({ client }) =>
    Promise.resolve(client ? null : preview({ url: 'https://example.org/c2' }))
  );
  render(LinkPreviewCard, { url: 'https://example.org/c2', encrypted: false });
  await settle();

  expect(core.rpc.messages.urlPreview.mock.calls).toEqual([
    [{ url: 'https://example.org/c2', client: true, service: 'https://embeds.test', tunnel: true }],
    [{ url: 'https://example.org/c2', service: null }],
  ]);
  expect(screen.getByRole('link', { name: /Example/ })).toBeInTheDocument();
});

test('a client-side answer is not followed by a homeserver request', async () => {
  preferences.clientEmbeds = true;
  preferences.urlPreviews = true;
  core.rpc.messages.urlPreview.mockResolvedValue(preview({ url: 'https://example.org/c3' }));
  render(LinkPreviewCard, { url: 'https://example.org/c3', encrypted: false });
  await settle();

  expect(core.rpc.messages.urlPreview).toHaveBeenCalledTimes(1);
});

test('an encrypted room needs its own consent for client-side embeds', async () => {
  preferences.clientEmbeds = true;
  core.rpc.messages.urlPreview.mockResolvedValue(preview());
  render(LinkPreviewCard, { url: 'https://example.org/c4', encrypted: true });
  await settle();

  expect(core.rpc.messages.urlPreview).not.toHaveBeenCalled();
});

test('an image-only preview opens the media viewer instead of the url', async () => {
  preferences.urlPreviews = true;
  core.rpc.messages.urlPreview.mockResolvedValue(
    preview({
      url: 'https://media.example/anim.gif',
      title: null,
      description: 'anim.gif',
      image: 'mxc://example.org/anim',
      image_mime: 'image/gif',
      image_width: 320,
      image_height: 240,
    })
  );
  render(LinkPreviewCardMediaHarness, {
    url: 'https://media.example/anim.gif',
    joinRule: 'invite',
  });

  await settle();

  expect(screen.queryByRole('link')).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: /Open/ }));
  expect(mediaViewerState.eventId).toBe('standalone-1');
});

test('a preview keeps its text but drops its picture where media previews are off (MSC4278)', async () => {
  preferences.urlPreviews = true;
  mediaPreviewSettings.global = { media_previews: 'off' };
  core.rpc.messages.urlPreview.mockResolvedValue(
    preview({
      url: 'https://example.org/pictured',
      image: 'mxc://example.org/thumb',
    })
  );
  render(LinkPreviewCardMediaHarness, {
    url: 'https://example.org/pictured',
    joinRule: 'invite',
  });

  await settle();

  expect(screen.getByRole('link', { name: /Example/ }).parentElement).toHaveClass('link-preview');
  expect(document.querySelector('.link-preview-image')).toBeNull();
});

test.each([
  ['https://example.org/ordinary', 'Example', null],
  ['https://example.org/image-only', null, null],
  ['https://youtu.be/MTn_bhTVr2U', 'A video', 'YouTube'],
])('the image at %s can be hidden without following its link', async (url, title, site_name) => {
  preferences.urlPreviews = true;
  const onDocumentClick = vi.fn();
  document.addEventListener('click', onDocumentClick);
  onTestFinished(() => {
    document.removeEventListener('click', onDocumentClick);
  });
  render(LinkPreviewCard, {
    url,
    encrypted: false,
    bundled: preview({
      url,
      title,
      site_name,
      image: 'mxc://example.org/preview-spoiler',
    }),
  });
  await tick();
  const hide = screen.getByRole('button', { name: 'Hide image' });
  expect(hide.closest('a')).toBeNull();
  await userEvent.click(hide);
  expect(document.querySelector('.spoilerable-media')).toHaveClass('spoilered');
  expect(onDocumentClick).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Reveal image' }));
  expect(document.querySelector('.spoilerable-media')).not.toHaveClass('spoilered');
});
