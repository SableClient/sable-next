import { afterEach, expect, test, vi } from 'vitest';
import { isTauri } from '@tauri-apps/api/core';
import { type as osType } from '@tauri-apps/plugin-os';

import { parseRuntimeConfig } from '#lib/config/runtime-config.js';

import { appName, pageTitle } from './brand.js';
import {
  communityFeatures,
  donateUrl,
  privacyUrl,
  reportTarget,
  SABLE_PRIVACY_URL,
  sourceUrl,
  supportRoom,
} from './links.js';
import { deviceDisplayName, oauthClientName, registrationEnabled } from './policy.js';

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

test('an unbranded deployment is Sable', async () => {
  expect(appName(sable)).toBe('Sable');
  expect(pageTitle('Settings', sable)).toBe('Settings - Sable');
  expect(pageTitle('', sable)).toBe('Sable');
  await expect(deviceDisplayName(sable)).resolves.toBe('Sable on Android');
  expect(privacyUrl(sable)).toBe(SABLE_PRIVACY_URL);
  expect(registrationEnabled(sable)).toBe(true);
});

test('a branded deployment names itself everywhere', async () => {
  expect(pageTitle('Settings', acme)).toBe('Settings - Acme');
  expect(pageTitle('Acme', acme)).toBe('Acme');
  await expect(deviceDisplayName(acme)).resolves.toBe('Acme on Android');
  expect(oauthClientName(acme)).toBe('Acme');
  expect(privacyUrl(acme)).toBe('https://acme.example/privacy');
  expect(registrationEnabled(acme)).toBe(false);
});

test('hiding community links keeps the deployment support room', () => {
  expect(communityFeatures(acme)).toBe(false);
  expect(communityFeatures(sable)).toBe(true);
  expect(sourceUrl(acme)).toBeNull();
  expect(donateUrl(acme)).toBeNull();
  expect(supportRoom(acme)).toBe('#help:acme.example');
  expect(supportRoom(parseRuntimeConfig({ hideCommunityLinks: true }))).toBeNull();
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

test('a nightly build says so in the device name', async () => {
  build.nightly = true;
  await expect(deviceDisplayName(sable)).resolves.toBe('Sable (Nightly) on Android');
  expect(oauthClientName(sable)).toBe('Sable (Nightly)');
});

test.each(['ios', 'android', 'macos', 'windows', 'linux'] as const)(
  'donation links on %s',
  (os) => {
    vi.mocked(isTauri).mockReturnValue(true);
    vi.mocked(osType).mockReturnValue(os);

    expect(donateUrl(sable)).toBe(os === 'ios' ? null : 'https://opencollective.com/sable');
    expect(donateUrl(acme)).toBeNull();
    expect(sourceUrl(sable)).not.toBeNull();
    expect(supportRoom(sable)).toBe('#general:sable.moe');
  }
);

test('web donations do not depend on the device OS', () => {
  vi.mocked(osType).mockReturnValue('ios');

  expect(donateUrl(sable)).toBe('https://opencollective.com/sable');
  expect(osType).not.toHaveBeenCalled();
});
