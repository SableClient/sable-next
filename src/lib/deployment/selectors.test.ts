import { afterEach, expect, test, vi } from 'vitest';
import { isTauri } from '@tauri-apps/api/core';

import { parseRuntimeConfig } from '#lib/config/runtime-config.js';

import { reportTarget } from './links.js';

const build = vi.hoisted(() => ({ nightly: false }));
vi.mock('#lib/platform/build-channel.js', () => ({ isNightlyBuild: () => build.nightly }));
vi.mock('#lib/platform/diagnostics.js', () => ({ deviceLabel: () => Promise.resolve('Android') }));
vi.mock('@tauri-apps/api/core', () => ({ isTauri: vi.fn(() => false) }));
vi.mock('@tauri-apps/plugin-os', () => ({ type: vi.fn(() => 'ios') }));

afterEach(() => {
  build.nightly = false;
  vi.clearAllMocks();
  vi.mocked(isTauri).mockReturnValue(false);
});

const sable = parseRuntimeConfig({});
const acme = parseRuntimeConfig({
  branding: { appName: 'Acme' },
  links: { privacy: 'https://acme.example/privacy', supportRoom: '#help:acme.example' },
  hideCommunityLinks: true,
  auth: { disableRegistration: true },
});

test('a problem is reported in the support room, else at the bug report link, else nowhere', () => {
  const bugReport = 'https://acme.example/bugs';
  expect(reportTarget(sable)).toEqual({ kind: 'room', room: '#general:sable.moe' });
  expect(reportTarget(parseRuntimeConfig({ links: { bugReport } }))).toEqual({
    kind: 'room',
    room: '#general:sable.moe',
  });
  expect(reportTarget(acme)).toEqual({ kind: 'room', room: '#help:acme.example' });
  expect(
    reportTarget(parseRuntimeConfig({ hideCommunityLinks: true, links: { bugReport } }))
  ).toEqual({ kind: 'url', url: bugReport });
  expect(reportTarget(parseRuntimeConfig({ hideCommunityLinks: true }))).toBeNull();
});
