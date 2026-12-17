import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const { copyImage, info, error, during, ClipboardFocusLost } = vi.hoisted(() => ({
  ClipboardFocusLost: class extends Error {},
  copyImage: vi.fn(),
  info: vi.fn(),
  error: vi.fn(),
  during: vi.fn((_message: string, work: () => Promise<unknown>) => work()),
}));
vi.mock('#lib/platform/clipboard.js', () => ({ copyImage, ClipboardFocusLost }));
vi.mock('#lib/ui/toasts.svelte.js', () => ({ toasts: { info, error, during } }));

import { MediaViewerActions } from './media-viewer-actions';

const actions = new MediaViewerActions(
  () => ({ url: 'blob:image', item: undefined, fileName: 'image.png' }),
  () => ({
    copying: 'copying',
    copied: 'copied',
    copyFailed: 'failed',
    copyInterrupted: 'interrupted',
    saved: 'saved',
    saveFailed: 'save failed',
  })
);
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockImplementation(() =>
        Promise.resolve(new Response(new Blob([new Uint8Array([1])], { type: 'image/png' })))
      )
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test('copy success is shown only after the platform clipboard completes', async () => {
  const nativeCopy = Promise.withResolvers<undefined>();
  copyImage.mockReturnValueOnce(nativeCopy.promise);
  const copying = actions.copyImage();
  await vi.waitFor(() => {
    expect(copyImage).toHaveBeenCalledOnce();
  });
  expect(info).not.toHaveBeenCalled();
  expect(await copyImage.mock.calls[0][0]).toBeInstanceOf(Blob);
  nativeCopy.resolve(undefined);
  await copying;
  expect(info).toHaveBeenCalledWith('copied');
  expect(error).not.toHaveBeenCalled();
});

test('platform clipboard failures show an error without reporting success', async () => {
  copyImage.mockRejectedValueOnce(new Error('native write failed'));
  await actions.copyImage();
  expect(error).toHaveBeenCalledWith('failed');
  expect(info).not.toHaveBeenCalled();
});

test('a copy dropped after losing focus says so', async () => {
  copyImage.mockRejectedValueOnce(new ClipboardFocusLost('lost focus'));
  await actions.copyImage();
  expect(error).toHaveBeenCalledWith('interrupted');
  expect(info).not.toHaveBeenCalled();
});

test('the copy runs under a busy toast', async () => {
  copyImage.mockResolvedValueOnce(undefined);
  await actions.copyImage();
  expect(during).toHaveBeenCalledWith('copying', expect.any(Function));
  expect(info).toHaveBeenCalledWith('copied');
});
