// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import type { Window as HappyDOMWindow } from 'happy-dom';
import { createRawSnippet, flushSync } from 'svelte';
import { expect, onTestFinished, test, vi } from 'vitest';

vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));
vi.mock('#lib/i18n.js', () => import('#lib/test-support/i18n.js'));
vi.mock('#lib/core/context.js');
vi.mock('./SidebarNav.svelte', () => import('./PreventedLinkHarness.test.svelte'));
vi.mock('./UserQuickTools.svelte', () => ({ default: () => {} }));
vi.mock('#lib/ui/CoreHealthBanner.svelte', () => ({ default: () => {} }));
const os = vi.hoisted(() => ({ ios: false }));
vi.mock('#lib/platform/os.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#lib/platform/os.js')>()),
  hasIosUserAgent: () => os.ios,
}));

import { goto } from '#lib/test-support/app-navigation.js';
import { setCurrentLanguage } from '#lib/language.svelte.js';
import { page, resetPage, visit } from '#lib/test-support/app-state.js';

import MobileNavDrawer from './MobileNavDrawer.svelte';

test('leaves a link click that was already handled to its own handler', async () => {
  const happyDOM = (window as unknown as HappyDOMWindow).happyDOM;
  const size = { width: window.innerWidth, height: window.innerHeight };
  happyDOM.setViewport({ width: 390, height: 844 });
  onTestFinished(() => {
    happyDOM.setViewport(size);
  });
  visit('/rooms/!room%3Aexample.org', { roomId: '!room:example.org' });
  page.state.mobileDrawer = 'open';
  render(MobileNavDrawer, {
    children: createRawSnippet(() => ({ render: () => '<p>Room</p>' })),
  });

  await userEvent.click(screen.getByRole('link', { name: 'Next room' }));

  expect(goto).not.toHaveBeenCalled();
});

function renderRoom(drawer: 'open' | 'closed') {
  const happyDOM = (window as unknown as HappyDOMWindow).happyDOM;
  const size = { width: window.innerWidth, height: window.innerHeight };
  happyDOM.setViewport({ width: 390, height: 844 });
  onTestFinished(() => {
    happyDOM.setViewport(size);
    resetPage();
    setCurrentLanguage('en', 'ltr');
  });
  visit('/rooms/!room%3Aexample.org', { roomId: '!room:example.org' });
  page.state.mobileDrawer = drawer;
  const { container } = render(MobileNavDrawer, {
    children: createRawSnippet(() => ({ render: () => '<p>Room</p>' })),
  });
  const viewport = container.querySelector('.drawer-viewport') as HTMLElement;
  Object.defineProperty(viewport, 'clientWidth', { value: 390 });
  viewport.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 0, width: 390, height: 844 });
  const track = container.querySelector('.drawer-track') as HTMLElement;
  const content = screen.getByText('Room');
  function fire(type: string, clientX: number): Event {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'touches', { value: [{ clientX, clientY: 400 }] });
    content.dispatchEvent(event);
    flushSync();
    return event;
  }
  return { track, fire };
}

test.each([
  { dir: 'ltr' as const, edge: 10, toward: 100 },
  { dir: 'rtl' as const, edge: 380, toward: -100 },
])('$dir on iOS opens the closed drawer only from its edge', ({ dir, edge, toward }) => {
  os.ios = true;
  onTestFinished(() => {
    os.ios = false;
  });
  setCurrentLanguage(dir === 'rtl' ? 'ar' : 'en', dir);
  const { track, fire } = renderRoom('closed');

  fire('touchstart', 200);
  fire('touchmove', 200 + toward);
  expect(track.style.transform).toBe('');
  fire('touchend', 200 + toward);

  fire('touchstart', edge);
  fire('touchmove', edge + toward);
  expect(track.style.transform).not.toBe('');
});

test('outside iOS the closed drawer still opens from mid-screen', () => {
  const { track, fire } = renderRoom('closed');

  fire('touchstart', 200);
  fire('touchmove', 300);

  expect(track.style.transform).not.toBe('');
});

test('a horizontal drawer drag claims the touch so the page does not scroll with it', () => {
  const { fire } = renderRoom('closed');

  fire('touchstart', 10);
  const pending = fire('touchmove', 14);
  const locked = fire('touchmove', 110);
  const following = fire('touchmove', 150);

  expect(pending.defaultPrevented).toBe(false);
  expect(locked.defaultPrevented).toBe(true);
  expect(following.defaultPrevented).toBe(true);
});

test('the open drawer closes from a swipe anywhere', () => {
  const { track, fire } = renderRoom('open');

  fire('touchstart', 200);
  const moved = fire('touchmove', 100);

  expect(track.style.transform).not.toBe('');
  expect(moved.defaultPrevented).toBe(true);
});
