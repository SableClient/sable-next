// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { afterEach, expect, test, vi } from 'vitest';
import { isTauri } from '@tauri-apps/api/core';
import { supporter } from '#lib/supporter/supporter.svelte.js';

vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('#lib/core/context.js');
vi.mock('@tauri-apps/api/core', () => ({ isTauri: vi.fn(() => false) }));
vi.mock('@tauri-apps/plugin-os', () => ({ type: () => 'ios' }));
const desktopDataDir = vi.hoisted(() => vi.fn(() => Promise.resolve<string | null>(null)));
vi.mock('#lib/platform/data-dir.js', () => ({ desktopDataDir }));

import AboutSettings from './AboutSettings.svelte';

afterEach(() => {
  vi.mocked(isTauri).mockReturnValue(false);
  vi.unstubAllGlobals();
  supporter.stop();
});

test.each(['web', 'ios'])('donation controls on %s', (platform) => {
  const native = platform === 'ios';
  vi.mocked(isTauri).mockReturnValue(native);
  supporter.config = { serviceUrl: 'https://awards.example', keys: {} };
  render(AboutSettings);

  expect(screen.getByRole('link', { name: 'Source code' })).toBeInTheDocument();
  if (native) {
    expect(screen.queryByRole('link', { name: 'Support Sable' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Support Sable' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Verify with Open Collective' })
    ).not.toBeInTheDocument();
  } else {
    expect(screen.getByRole('link', { name: 'Support Sable' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Support Sable' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Verify with Open Collective' })).toBeInTheDocument();
  }
});
