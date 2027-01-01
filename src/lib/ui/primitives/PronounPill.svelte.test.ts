// @vitest-environment happy-dom

import { render } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { preferences } from '#lib/settings/preferences.svelte.js';
import { fakeResizeObserver } from '#lib/test-support/resize-observer.js';

import PronounPill from './PronounPill.svelte';

const PILL_WIDTH_PER_CHAR = 10;
const pronouns = [
  { summary: 'he/him', language: null },
  { summary: 'she/her', language: null },
  { summary: 'they/them', language: null },
];

const observer = fakeResizeObserver();
let containerWidth = 0;

function widthOf(target: Element): number {
  if (target.classList.contains('pronoun-pill-container')) return containerWidth;
  return ((target as HTMLElement).dataset.text?.length ?? 0) * PILL_WIDTH_PER_CHAR;
}

async function resize() {
  observer.resize((target) => ({ width: widthOf(target), height: 16 }));
  await tick();
}

beforeEach(() => {
  containerWidth = 0;
});

afterEach(() => {
  vi.restoreAllMocks();
  preferences.pronounPillLimit = '3';
});

async function renderFitted(width: number) {
  containerWidth = width;
  const view = render(PronounPill, { pronouns, pillClass: 'test-pill' });
  await tick();
  await resize();
  return view;
}

function shown(container: HTMLElement) {
  return Array.from(container.querySelectorAll('.pronoun-pill-row > .pronoun-pill'), (pill) =>
    pill.textContent.trim()
  );
}

test('shows as many whole pronouns as fit, followed by a +N pill for the rest', async () => {
  const { container } = await renderFitted(200);
  expect(shown(container)).toEqual(['he/him', 'she/her', '+1']);
});

test('always adds a +N pill for pronouns beyond the configured limit', async () => {
  preferences.pronounPillLimit = '1';
  const { container } = await renderFitted(300);
  expect(shown(container)).toEqual(['he/him', '+2']);
});
