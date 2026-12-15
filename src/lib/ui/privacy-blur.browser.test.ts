import { afterEach, expect, test } from 'vitest';
import { userEvent } from 'vitest/browser';

import '../../styles.css';

function mount() {
  document.documentElement.dataset.blurMedia = 'on';
  document.body.innerHTML =
    '<div class="privacy-media" style="transition: none"><button>Image</button></div><p>Elsewhere</p>';
  const media = document.querySelector<HTMLElement>('.privacy-media');
  const button = media?.querySelector('button');
  const elsewhere = document.querySelector('p');
  if (!media || !button || !elsewhere) throw new Error('fixture missing');
  return { media, button, elsewhere };
}

const blurred = (element: HTMLElement) => getComputedStyle(element).filter !== 'none';

afterEach(() => {
  delete document.documentElement.dataset.blurMedia;
  document.body.innerHTML = '';
});

test('media blurs again once the pointer leaves, even after a click focused it', async () => {
  const { media, button, elsewhere } = mount();
  await userEvent.click(button);
  expect(blurred(media)).toBe(false);
  await userEvent.hover(elsewhere);
  expect(blurred(media)).toBe(true);
});

test('keyboard focus reveals media', () => {
  const { media, button } = mount();
  button.focus({ focusVisible: true });
  expect(blurred(media)).toBe(false);
});

test('keyboard focus reveals media that is itself the focusable element', () => {
  document.documentElement.dataset.blurMedia = 'on';
  document.body.innerHTML = '<button class="privacy-media" style="transition: none">Image</button>';
  const media = document.querySelector<HTMLElement>('.privacy-media');
  if (!media) throw new Error('fixture missing');
  media.focus({ focusVisible: true });
  expect(blurred(media)).toBe(false);
});
