import { afterEach, expect, test, vi } from 'vitest';

vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));
vi.mock('#lib/platform/diagnostics.js', () => ({
  describePlatform: () => Promise.resolve('Linux'),
}));
vi.mock('#lib/platform/external-links.js', () => ({
  openExternalUrl: vi.fn(),
  opensExternalUrls: () => false,
}));

import { parseRuntimeConfig } from '#lib/config/runtime-config.js';
import { configuration } from '#lib/deployment/configuration.svelte.js';
import { goto } from '#lib/test-support/app-navigation.js';

import { pendingReport, reportProblem } from './report-problem.svelte.js';

const account = configuration.account;

afterEach(() => {
  configuration.account = account;
  pendingReport.current = null;
  vi.unstubAllGlobals();
});

test('a problem goes to the support room with the app version, platform and details', async () => {
  await reportProblem('Call diagnostics');

  expect(goto).toHaveBeenCalledWith(expect.stringContaining('/to/%23general%3Asable.moe'));
  expect(pendingReport.current?.room).toBe('#general:sable.moe');
  expect(pendingReport.current?.description).toMatch(/^Sable v\S+ on Linux\n\nCall diagnostics$/);
});

test('without a support room, a problem opens the bug report link', async () => {
  const open = vi.fn();
  vi.stubGlobal('window', { open });
  configuration.account = parseRuntimeConfig({
    hideCommunityLinks: true,
    links: { bugReport: 'https://acme.example/bugs' },
  });

  await reportProblem();

  expect(open).toHaveBeenCalledWith('https://acme.example/bugs', '_blank', 'noopener,noreferrer');
  expect(goto).not.toHaveBeenCalled();
  expect(pendingReport.current).toBeNull();
});

test('without a support room or bug report link, nothing opens', async () => {
  const open = vi.fn();
  vi.stubGlobal('window', { open });
  configuration.account = parseRuntimeConfig({ hideCommunityLinks: true });

  await reportProblem();

  expect(open).not.toHaveBeenCalled();
  expect(goto).not.toHaveBeenCalled();
  expect(pendingReport.current).toBeNull();
});
