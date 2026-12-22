import { expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

import type { StagedFile } from '#lib/composer/composer-files.js';

import ComposerAttachments from './ComposerAttachments.svelte';

function video(file: File, gif?: boolean): StagedFile {
  return { id: 3, file, spoiler: false, metadata: 'location', gif };
}

function junk(): File {
  return new File(['clip'], 'clip.mp4', { type: 'video/mp4' });
}

function props(files: StagedFile[], onSetGif = vi.fn()) {
  return {
    files,
    onRemove: vi.fn(),
    onToggleSpoiler: vi.fn(),
    onSetAlt: vi.fn(),
    onSetMetadata: vi.fn(),
    onSetGif,
    onReplace: vi.fn(),
  };
}

test('a staged video can be sent as a GIF or back to automatic', async () => {
  const onSetGif = vi.fn();
  await render(ComposerAttachments, props([video(junk())], onSetGif));

  await page.getByRole('button', { name: 'Playback for clip.mp4' }).click();
  await expect
    .element(page.getByRole('menuitemradio', { name: /^Automatic/ }))
    .toHaveAttribute('aria-checked', 'true');
  await page.getByRole('menuitemradio', { name: 'GIF: loops without sound' }).click();

  expect(onSetGif).toHaveBeenCalledWith(3, true);
});

test('a video chosen as a GIF says so on its thumbnail', async () => {
  const screen = await render(ComposerAttachments, props([video(junk(), true)]));

  expect(screen.container.querySelector('.thumb-badge')?.textContent.trim()).toBe('GIF');
  await expect
    .element(page.getByRole('button', { name: 'Preview clip.mp4, sends as a GIF' }))
    .toBeVisible();
});

test('a silent clip left on automatic shows that it will send as a GIF', async () => {
  const clip = new URL(
    '../../../../crates/sable-model/tests/fixtures/clips/silent.mp4',
    import.meta.url
  );
  const bytes = await (await fetch(clip)).blob();
  await render(
    ComposerAttachments,
    props([video(new File([bytes], 'clip.mp4', { type: 'video/mp4' }))])
  );

  await expect
    .element(page.getByRole('button', { name: 'Preview clip.mp4, sends as a GIF' }))
    .toBeVisible();
  await page.getByRole('button', { name: 'Playback for clip.mp4' }).click();
  await expect
    .element(page.getByRole('menuitemradio', { name: 'Automatic: sends as a GIF' }))
    .toHaveAttribute('aria-checked', 'true');
});

test('describing an image from its preview returns to the preview', async () => {
  const onSetAlt = vi.fn();
  const image = new File([''], 'photo.png', { type: 'image/png' });
  const staged: StagedFile = { id: 5, file: image, spoiler: false, metadata: 'location' };
  const screen = await render(ComposerAttachments, { ...props([staged]), onSetAlt });

  await page.getByRole('button', { name: 'Preview photo.png' }).click();
  const preview = page.getByRole('dialog', { name: 'Attachment preview' });
  const describe = preview.getByRole('button', { name: 'Describe photo.png' });
  await describe.click();
  await userEvent.keyboard('A cat');
  await page.getByRole('button', { name: 'Save' }).click();

  expect(onSetAlt).toHaveBeenCalledWith(5, 'A cat');
  await screen.rerender({ files: [{ ...staged, alt: 'A cat' }] });
  await expect.element(describe).toHaveFocus();
  await describe.click();
  await expect.element(page.getByRole('textbox', { name: 'Image description' })).toHaveFocus();
  await userEvent.keyboard('{Escape}');
  await expect.element(describe).toHaveFocus();
});
