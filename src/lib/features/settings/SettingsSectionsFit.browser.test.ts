import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

vi.mock('#lib/core/context.js', async () => {
  const mock = await import('#lib/core/__mocks__/context.js');
  return { useCoreClient: () => mock.core, provideCoreClient: vi.fn() };
});
vi.mock('#lib/platform/overlay-back.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#lib/platform/overlay-back.svelte.js')>()),
  holdOverlayBack: () => {},
}));
vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));

import { core } from '#lib/core/__mocks__/context.js';
import { findCategory } from '#lib/settings/registry.js';
import { wideBannerProfile as profile, widePng } from '#lib/test-support/wide-banner.js';

import { findStandaloneSection, settingsNavGroups } from './sections.js';
import SettingsPanelHarness from './SettingsPanelHarness.test.svelte';

beforeEach(() => {
  Object.assign(core, {
    session: { user_id: '@me:example.org', account_id: 'a1', homeserver: 'example.org' },
    encryption: null,
    userProfile: vi.fn(() => Promise.resolve(profile)),
    profile: vi.fn(() => profile),
    fetchMedia: vi.fn(widePng),
  });
  core.commands = core;
});

afterEach(async () => {
  document.documentElement.style.removeProperty('--font-scale');
  document.documentElement.style.removeProperty('--text-scale');
  await page.viewport(414, 800);
});

const sections = settingsNavGroups
  .flatMap((group) => group.sections)
  .filter((id) => findStandaloneSection(id) ?? findCategory(id));

function escapingNodes(limit: number): string[] {
  const outside = (node: Element) => node.getBoundingClientRect().right > limit + 1;
  return [...document.querySelectorAll('.settings-scroll *')]
    .filter((node) => outside(node) && node.parentElement && !outside(node.parentElement))
    .map((node) => `${node.tagName.toLowerCase()} "${node.textContent.trim().slice(0, 40)}"`);
}

function splitWords(): string[] {
  const words: string[] = [];
  const copy = document.querySelectorAll('.setting-row .name, .setting-row .settings-description');
  for (const node of copy) {
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      for (const match of (text.textContent ?? '').matchAll(/(?<=^|\s)[A-Za-z]{4,}(?=\s|$)/g)) {
        const range = document.createRange();
        range.setStart(text, match.index);
        range.setEnd(text, match.index + match[0].length);
        const lines = new Set([...range.getClientRects()].map((rect) => Math.round(rect.top)));
        if (lines.size > 1) words.push(match[0]);
      }
    }
  }
  return words;
}

for (const zoom of [1, 1.5]) {
  test(`mobile: every settings section fits 375px without splitting words at ${String(zoom * 100)}% zoom`, async () => {
    await page.viewport(375, 812);
    document.documentElement.style.setProperty('--font-scale', String(zoom));
    document.documentElement.style.setProperty('--text-scale', String(zoom));
    expect(sections.length).toBeGreaterThan(10);

    const escapes: Record<string, string[]> = {};
    const split: Record<string, string[]> = {};
    for (const section of sections) {
      const screen = await render(SettingsPanelHarness, { section, shallow: true });
      await vi.waitFor(() => {
        expect(document.querySelector('.settings-scroll')).not.toBeNull();
      });
      await document.fonts.ready;
      const escaped = escapingNodes(document.documentElement.clientWidth);
      if (escaped.length > 0) escapes[section] = escaped;
      const words = splitWords();
      if (words.length > 0) split[section] = words;
      await screen.unmount();
    }
    expect(split).toEqual({});
    expect(escapes).toEqual({});
  }, 120_000);
}
