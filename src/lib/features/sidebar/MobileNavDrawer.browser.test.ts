import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest';
import { commands, page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

vi.mock('$app/state', () => import('#lib/test-support/routed-app.svelte.js'));
vi.mock('$app/navigation', () => import('#lib/test-support/routed-app.svelte.js'));
vi.mock('#lib/core/context.js', () => import('#lib/core/__mocks__/context.js'));
vi.mock('#lib/features/call/call-session.svelte.js', () => ({
  useCallSession: () => ({ active: false, roomId: null }),
}));
vi.mock('#lib/spaces/sidebar-layout.svelte.js', () => ({
  useSpaceSidebar: () => ({ items: [], openFolders: new Set() }),
}));
vi.mock('#lib/rooms/presence.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#lib/rooms/presence.svelte.js')>()),
  usePresenceStore: () => ({ get: () => null, peek: () => null }),
}));

import type { CoreClient } from '#lib/core/client.svelte.js';
import { core } from '#lib/core/__mocks__/context.js';
import { visit } from '#lib/test-support/routed-app.svelte.js';
import { matchesAppLayout } from '#lib/ui/app-layout.svelte.js';
import Harness from './AppShellHarness.test.svelte';

declare module 'vitest/browser' {
  interface BrowserCommands {
    emulateReducedMotion: (motion: 'reduce' | 'no-preference') => Promise<void>;
  }
}

const shellCore = core as unknown as CoreClient;

beforeEach(async () => {
  Object.assign(core, {
    accounts: [],
    crashed: null,
    deviceList: [],
    localNetworkBlocked: null,
    localNetworkOffer: null,
    verification: null,
  });
  await page.viewport(412, 915);
  await commands.emulateReducedMotion('no-preference');
});

afterEach(async () => {
  await commands.emulateReducedMotion('reduce');
  await page.viewport(414, 800);
});

const ROOM = '/rooms/!room:example.test';

function trackOffset(): number {
  const track = document.querySelector('.drawer-track');
  if (!track) throw new Error('the drawer track is not rendered');
  return new DOMMatrix(getComputedStyle(track).transform).m41;
}

function sampleDuring(ms: number, sample: () => void): Promise<void> {
  return new Promise((resolve) => {
    const started = performance.now();
    const tick = () => {
      sample();
      if (performance.now() - started < ms) requestAnimationFrame(tick);
      else resolve();
    };
    requestAnimationFrame(tick);
  });
}

const sliding = (offset: number) => offset < -1 && offset > -411;

test('the list slides over the room, and the panels swap inert only once the slide has settled', async () => {
  visit(ROOM, { roomId: '!room:example.test' });
  const screen = await render(Harness, { core: shellCore });
  await expect.poll(() => matchesAppLayout()).toBe(false);
  const toggle = screen.getByRole('button', { name: 'Show room list' });
  await expect.element(toggle).toHaveAttribute('aria-pressed', 'false');
  const navigation = document.querySelector<HTMLElement>('.navigation-panel');
  const content = document.querySelector<HTMLElement>('.content-panel');
  if (!navigation || !content) throw new Error('the drawer panels are not rendered');
  expect(navigation.inert).toBe(true);
  expect(content.inert).toBe(false);

  const samples: { offset: number; contentInert: boolean }[] = [];
  const sampling = sampleDuring(600, () => {
    samples.push({ offset: trackOffset(), contentInert: content.inert });
  });
  document.getElementById('drawer-toggle')?.click();
  await sampling;

  await expect
    .element(screen.getByRole('button', { name: 'Show conversation' }))
    .toHaveAttribute('aria-pressed', 'true');
  const slide = samples.filter(({ offset }) => sliding(offset));
  expect(slide.length).toBeGreaterThan(0);
  expect(slide.filter(({ contentInert }) => contentInert)).toEqual([]);
  expect(Math.abs(samples.at(-1)?.offset ?? Number.NaN)).toBeLessThan(1);
  expect(content.inert).toBe(true);
  expect(navigation.inert).toBe(false);
});

test('a tab away from the room list jumps rather than sliding the list off', async () => {
  visit('/direct');
  const screen = await render(Harness, { core: shellCore });
  await expect.poll(() => matchesAppLayout()).toBe(false);
  await expect
    .element(screen.getByRole('button', { name: 'Show conversation' }))
    .toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => Math.abs(trackOffset())).toBeLessThan(1);
  const tab = document.querySelector<HTMLElement>(
    '.navigation-panel .mobile-tools a[href="/navigate"]'
  );
  if (!tab) throw new Error('the navigate tab is not rendered');

  const offsets: number[] = [];
  const sampling = sampleDuring(600, () => {
    offsets.push(trackOffset());
  });
  tab.click();
  await sampling;

  expect(offsets.at(-1)).toBeLessThan(-400);
  expect(offsets.filter(sliding)).toEqual([]);
});

test('tapping the current page in the list closes the list', async () => {
  visit('/direct');
  const screen = await render(Harness, { core: shellCore });
  await expect.poll(() => matchesAppLayout()).toBe(false);
  const toggle = screen.getByRole('button', { name: 'Show conversation' });
  await expect.element(toggle).toHaveAttribute('aria-pressed', 'true');

  document.querySelector<HTMLElement>('.navigation-panel a[href="/direct"]')?.click();

  await expect
    .element(screen.getByRole('button', { name: 'Show room list' }))
    .toHaveAttribute('aria-pressed', 'false');
  await expect.element(screen.getByRole('button', { name: 'Page content' })).toBeVisible();
});

test.each([
  { name: 'a plain panel', path: '/settings', ownsTop: false, header: undefined },
  { name: 'a back bar', path: '/explore', ownsTop: false, header: '.mobile-back-bar' },
  {
    name: 'a page that owns the top inset',
    path: '/rooms/!room:example.test',
    ownsTop: true,
    header: undefined,
  },
])(
  'the offline banner takes the top inset once, with $name',
  async ({ path, ownsTop, header: headerSelector }) => {
    document.documentElement.style.setProperty('--safe-area-inset-top', '47px');
    onTestFinished(() => {
      document.documentElement.style.removeProperty('--safe-area-inset-top');
      Object.assign(core, { crashed: null });
    });
    Object.assign(core, { crashed: 'core stopped' });
    visit(path, path.startsWith('/rooms/') ? { roomId: '!room:example.test' } : {});
    await render(Harness, { core: shellCore, ownsTop });
    await expect.poll(() => matchesAppLayout()).toBe(false);
    const banner = document.querySelector<HTMLElement>('.content-panel > [role="alert"]');
    if (!banner) throw new Error('the banner is not rendered');

    const bannerRect = banner.getBoundingClientRect();
    expect(bannerRect.top).toBe(0);
    expect(Number.parseFloat(getComputedStyle(banner).paddingTop)).toBeGreaterThanOrEqual(47);
    const content = document.querySelector<HTMLElement>('#main-content');
    if (!content) throw new Error('the content is not rendered');
    expect(getComputedStyle(content).getPropertyValue('--edge-inset-top')).toBe('0px');
    const header = headerSelector && document.querySelector<HTMLElement>(headerSelector);
    if (header) {
      expect(header.getBoundingClientRect().top).toBeCloseTo(bannerRect.bottom, 0);
    } else {
      expect(content.getBoundingClientRect().top).toBeCloseTo(bannerRect.bottom, 0);
    }
  }
);

test.each<{ path: string; panel: string | null; params: Record<string, string> }>([
  { path: '/direct', panel: 'navigation-panel', params: {} },
  { path: '/inbox', panel: 'content-panel', params: {} },
  { path: '/profile', panel: 'content-panel', params: {} },
  { path: ROOM, panel: null, params: { roomId: '!room:example.test' } },
])(
  'only the visible bottom bar stays live through a tab fade on $path',
  async ({ path, panel, params }) => {
    visit(path, params);
    await render(Harness, { core: shellCore });
    await expect.poll(() => matchesAppLayout()).toBe(false);

    const live = () =>
      [...document.querySelectorAll<HTMLElement>('.mobile-tools')]
        .filter((bar) => getComputedStyle(bar).viewTransitionName === 'tab-bar')
        .map((bar) => (bar.closest('.navigation-panel') ? 'navigation-panel' : 'content-panel'));
    await expect.poll(live).toEqual(panel === null ? [] : [panel]);
  }
);
