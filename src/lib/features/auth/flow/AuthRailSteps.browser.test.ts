import { afterEach, expect, test, vi } from 'vitest';
import { commands, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));

import AuthRailStepsHarness from './AuthRailStepsHarness.test.svelte';

declare module 'vitest/browser' {
  interface BrowserCommands {
    emulateReducedMotion: (motion: 'reduce' | 'no-preference') => Promise<void>;
  }
}

afterEach(async () => {
  await commands.emulateReducedMotion('reduce');
  await page.viewport(414, 800);
});

function rail(): HTMLElement {
  const node = document.querySelector<HTMLElement>('.rail');
  if (!node) throw new Error('the rail is not rendered');
  return node;
}

function offCentre(): number {
  const card = rail().querySelector<HTMLElement>(':scope > .auth-card.active');
  if (!card) throw new Error('the active card is not rendered');
  const track = rail();
  return Math.round(
    track.scrollLeft - (card.offsetLeft - (track.clientWidth - card.offsetWidth) / 2)
  );
}

test('mobile: neighbouring cards are dimmed and stay out of the rail view', async () => {
  await page.viewport(390, 500);
  const screen = await render(AuthRailStepsHarness);
  await expect.element(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '2');

  const neighbours = [
    rail().querySelector<HTMLElement>(':scope > .auth-card.before'),
    rail().querySelector<HTMLElement>(':scope > .auth-card.after'),
  ];
  for (const card of neighbours) {
    if (!card) throw new Error('a neighbouring card is not rendered');
    await expect.poll(() => Number(getComputedStyle(card).opacity)).toBeGreaterThan(0);
    expect(Number(getComputedStyle(card).opacity)).toBeLessThan(1);
    const bounds = card.getBoundingClientRect();
    const view = rail().getBoundingClientRect();
    expect(Math.max(0, Math.min(view.right, bounds.right) - Math.max(view.left, bounds.left))).toBe(
      0
    );
  }
  expect(neighbours[1]?.querySelector('.stage-activation')).toBeNull();
});

test('mobile: moving between cards keeps the page scrolled', async () => {
  await page.viewport(390, 500);
  const screen = await render(AuthRailStepsHarness);
  screen.container.style.height = '100vh';
  const scroller = document.querySelector<HTMLElement>('.auth-page');
  if (!scroller) throw new Error('the page is not rendered');
  scroller.scrollTop = 400;
  const scrolled = scroller.scrollTop;
  expect(scrolled).toBeGreaterThan(0);

  await userEvent.click(screen.getByRole('button', { name: 'Back', exact: true }));
  await expect.element(screen.getByRole('heading', { name: 'Profile' })).toHaveFocus();
  expect(scroller.scrollTop).toBe(scrolled);
  await userEvent.click(screen.getByRole('button', { name: 'Next', exact: true }));
  await expect.element(screen.getByRole('heading', { name: 'Notifications' })).toHaveFocus();
  expect(scroller.scrollTop).toBe(scrolled);
});

test('moving to the next step gives full opacity only to the cards in transition', async () => {
  await commands.emulateReducedMotion('no-preference');
  await page.viewport(390, 800);
  const screen = await render(AuthRailStepsHarness, { activeIndex: 0 });
  await expect.element(screen.getByRole('heading', { name: 'Profile' })).toHaveFocus();
  await new Promise((resolve) => setTimeout(resolve, 300));

  const sampling = new Promise<string[]>((resolve) => {
    const seen = new Set<string>();
    const started = performance.now();
    const sample = () => {
      document.querySelectorAll<HTMLElement>('.rail > .auth-card').forEach((element, index) => {
        if (Number(getComputedStyle(element).opacity) >= 0.9) seen.add(String(index));
      });
      if (performance.now() - started < 1500) requestAnimationFrame(sample);
      else resolve([...seen].sort());
    };
    requestAnimationFrame(sample);
  });
  await userEvent.click(screen.getByRole('button', { name: 'Next', exact: true }));

  expect(await sampling).toEqual(['0', '1']);
});

test('a relayout settles the rail back onto the current step', async () => {
  await page.viewport(390, 800);
  await render(AuthRailStepsHarness);
  await expect.poll(offCentre).toBe(0);

  for (const [width, height] of [
    [360, 640],
    [1280, 800],
    [390, 500],
  ]) {
    await page.viewport(width, height);
    await expect.poll(offCentre).toBe(0);
  }
});
