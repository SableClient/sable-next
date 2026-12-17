import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const { copyImage, info, error, pending, dismiss, ClipboardFocusLost } = vi.hoisted(() => ({
  ClipboardFocusLost: class extends Error {},
  copyImage: vi.fn(),
  info: vi.fn(),
  error: vi.fn(),
  pending: vi.fn(() => 7),
  dismiss: vi.fn(),
}));
vi.mock('#lib/platform/clipboard.js', () => ({ copyImage, ClipboardFocusLost }));
vi.mock('#lib/ui/toasts.svelte.js', () => ({ toasts: { info, error, pending, dismiss } }));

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

test('a slow copy shows progress until it finishes', async () => {
  vi.useFakeTimers();
  const nativeCopy = Promise.withResolvers<undefined>();
  copyImage.mockReturnValueOnce(nativeCopy.promise);
  const copying = actions.copyImage();
  await vi.advanceTimersByTimeAsync(300);
  expect(pending).toHaveBeenCalledWith('copying');
  expect(dismiss).not.toHaveBeenCalled();
  nativeCopy.resolve(undefined);
  await copying;
  expect(dismiss).toHaveBeenCalledWith(7);
  expect(info).toHaveBeenCalledWith('copied');
});

test('a quick copy shows no progress', async () => {
  vi.useFakeTimers();
  copyImage.mockResolvedValueOnce(undefined);
  await actions.copyImage();
  await vi.advanceTimersByTimeAsync(300);
  expect(pending).not.toHaveBeenCalled();
  expect(info).toHaveBeenCalledWith('copied');
});
