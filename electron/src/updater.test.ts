import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  app: {
    isPackaged: true,
    getVersion: (): string => '2.0.0',
    getAppPath: (): string => 'electron',
  },
  setFeedURL: vi.fn(),
  handle: vi.fn<(channel: string, handler: (event: { senderFrame: object }) => unknown) => void>(),
  checkForUpdates: vi.fn(),
}));

vi.mock('electron', () => ({
  app: mocks.app,
  ipcMain: { handle: mocks.handle },
  net: { fetch: (...args: Parameters<typeof fetch>) => fetch(...args) },
}));
vi.mock('electron-updater', () => ({ autoUpdater: mocks }));

import { registerUpdater, supportsAutoUpdate } from './updater';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

let payloads: string;

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  payloads = mkdtempSync(join(tmpdir(), 'sable-payloads-'));
  vi.stubGlobal('__SABLE_APP_VERSION__', '2.0.0');
  vi.stubGlobal('__SABLE_PAYLOAD_KEY__', '');
  vi.stubGlobal('process', {
    ...process,
    platform: 'linux',
    resourcesPath: '/opt/Sable/resources',
  });
  vi.stubEnv('FLATPAK_ID', '');
  vi.stubEnv('APPIMAGE', '');
  mocks.app.isPackaged = true;
  mocks.app.getVersion = () => '2.0.0';
  mocks.app.getAppPath = () => 'electron';
});

test('package-managed Linux installs do not configure or check the self-update feed', async () => {
  expect(supportsAutoUpdate()).toBe(false);
  registerUpdater(() => true, payloads);
  expect(mocks.setFeedURL).not.toHaveBeenCalled();
  const handler = mocks.handle.mock.calls.find(([channel]) => channel === 'sable-update-check');
  expect(handler).toBeDefined();
  expect(await handler?.[1]({ senderFrame: {} })).toBeNull();
  expect(mocks.checkForUpdates).not.toHaveBeenCalled();
});

test('AppImages install their own updates', () => {
  vi.stubEnv('APPIMAGE', '/home/user/Sable.AppImage');
  expect(supportsAutoUpdate()).toBe(true);
});

test('FreeBSD does not offer self updates', () => {
  vi.stubGlobal('process', { ...process, platform: 'freebsd' });
  expect(supportsAutoUpdate()).toBe(false);
});

test('Flatpak and development builds do not offer self updates', () => {
  vi.stubEnv('FLATPAK_ID', 'moe.sable.client');
  expect(supportsAutoUpdate()).toBe(false);
  vi.stubEnv('FLATPAK_ID', '');
  mocks.app.isPackaged = false;
  expect(supportsAutoUpdate()).toBe(false);
});

test.each(['darwin', 'win32'])('%s retains updates without Linux metadata', (platform) => {
  vi.stubGlobal('process', { ...process, platform });
  expect(supportsAutoUpdate()).toBe(true);
});

test('MAS builds do not configure or check for updates', async () => {
  vi.stubGlobal('process', { ...process, platform: 'darwin', mas: true });
  expect(supportsAutoUpdate()).toBe(false);
  registerUpdater(() => true, payloads);
  expect(mocks.setFeedURL).not.toHaveBeenCalled();
  const handler = mocks.handle.mock.calls.find(([channel]) => channel === 'sable-update-check');
  expect(handler).toBeDefined();
  expect(await handler?.[1]({ senderFrame: {} })).toBeNull();
  expect(mocks.checkForUpdates).not.toHaveBeenCalled();
});

test.each([
  ['2.0.0', 'latest/latest-linux.yml'],
  ['2.0.1-nightly.261102225045.g31a82d40d5f4', 'nightly/nightly-linux.yml'],
])('Flatpak %s reads the latest version from its own channel feed', async (version, feed) => {
  vi.stubEnv('FLATPAK_ID', 'moe.sable.client');
  vi.resetModules();
  mocks.app.getVersion = () => version;
  const fetch = vi.fn().mockResolvedValue({
    ok: true,
    text: () => Promise.resolve('version: 2.1.0\nfiles:\n  - url: sable.AppImage\n'),
  });
  vi.stubGlobal('fetch', fetch);
  const updater = await import('./updater');
  updater.registerUpdater(
    () => true,
    payloads,
    (notify) => {
      notify();
    }
  );
  const handler = mocks.handle.mock.calls.find(
    ([channel]) => channel === 'sable-update-latest-version'
  );
  expect(await handler?.[1]({ senderFrame: {} })).toBe('2.1.0');
  expect(fetch).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`/download/${feed}$`)), {
    cache: 'no-store',
  });
});

test('Flatpak waits for its remote to have the update before reporting it', async () => {
  vi.stubEnv('FLATPAK_ID', 'moe.sable.client');
  const fetch = vi.fn(() => Promise.resolve(new Response('version: 2.1.0\nfiles: []\n')));
  vi.stubGlobal('fetch', fetch);
  let notify = (): void => {};
  registerUpdater(
    () => true,
    payloads,
    (callback) => {
      notify = callback;
    }
  );
  const handler = mocks.handle.mock.calls.find(
    ([channel]) => channel === 'sable-update-latest-version'
  );
  expect(await handler?.[1]({ senderFrame: {} })).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
  notify();
  expect(await handler?.[1]({ senderFrame: {} })).toBe('2.1.0');
});

test('self-updating builds leave the latest version to the updater', async () => {
  vi.stubEnv('APPIMAGE', '/home/user/Sable.AppImage');
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  registerUpdater(() => true, payloads);
  const handler = mocks.handle.mock.calls.find(
    ([channel]) => channel === 'sable-update-latest-version'
  );
  expect(await handler?.[1]({ senderFrame: {} })).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

test('an rpm or deb install reports the latest release instead of installing it', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('version: 2.4.0\nfiles: []\n')))
  );
  registerUpdater(() => true, payloads);
  const check = mocks.handle.mock.calls.find(([channel]) => channel === 'sable-update-check');
  const latest = mocks.handle.mock.calls.find(
    ([channel]) => channel === 'sable-update-latest-version'
  );
  expect(await check?.[1]({ senderFrame: {} })).toBeNull();
  expect(mocks.checkForUpdates).not.toHaveBeenCalled();
  expect(await latest?.[1]({ senderFrame: {} })).toBe('2.4.0');
});

test.each(['gentoo', 'nix'])(
  'a %s install leaves update notices to its repository',
  async (type) => {
    const resources = mkdtempSync(join(tmpdir(), 'sable-updater-'));
    writeFileSync(join(resources, 'package-type'), `${type}\n`);
    mocks.app.getAppPath = () => join(resources, 'app.asar');
    const fetch = vi.fn(() => Promise.resolve(new Response('version: 2.4.0\nfiles: []\n')));
    vi.stubGlobal('fetch', fetch);
    registerUpdater(() => true, payloads);
    const latest = mocks.handle.mock.calls.find(
      ([channel]) => channel === 'sable-update-latest-version'
    );
    expect(await latest?.[1]({ senderFrame: {} })).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  }
);

function signedFeed(privateKey: KeyObject, fields: Record<string, unknown>): string {
  const payload = JSON.stringify({
    version: '2.1.0',
    platform: 'linux',
    arch: process.arch,
    shell: 'shell-a',
    url: 'https://example.invalid/payload.tar.gz',
    sha512: '',
    size: 1,
    ...fields,
  });
  return JSON.stringify({
    payload,
    signature: sign(null, Buffer.from(payload), privateKey).toString('base64'),
  });
}

function payloadInstall(): KeyObject {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  vi.stubGlobal('__SABLE_PAYLOAD_KEY__', publicKey.export({ type: 'spki', format: 'pem' }));
  const appPath = join(mkdtempSync(join(tmpdir(), 'sable-shell-')), 'app.asar');
  mkdirSync(join(appPath, 'dist'), { recursive: true });
  writeFileSync(join(appPath, 'dist', 'shell-id'), 'shell-a\n');
  writeFileSync(join(appPath, 'package.json'), '{}');
  mocks.app.getAppPath = () => appPath;
  return privateKey;
}

test('a tarball install offers a payload built for its shell', async () => {
  const key = payloadInstall();
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response(signedFeed(key, {}))))
  );
  expect(supportsAutoUpdate()).toBe(true);
  registerUpdater(() => true, payloads);
  const check = mocks.handle.mock.calls.find(([channel]) => channel === 'sable-update-check');
  expect(await check?.[1]({ senderFrame: {} })).toEqual({ version: '2.1.0', notes: undefined });
  expect(mocks.checkForUpdates).not.toHaveBeenCalled();
});

test('a payload for another shell leaves the release to the package manager', async () => {
  const key = payloadInstall();
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) =>
      Promise.resolve(
        new Response(
          url.endsWith('.json') ? signedFeed(key, { shell: 'shell-b' }) : 'version: 2.1.0\n'
        )
      )
    )
  );
  registerUpdater(() => true, payloads);
  const check = mocks.handle.mock.calls.find(([channel]) => channel === 'sable-update-check');
  const latest = mocks.handle.mock.calls.find(
    ([channel]) => channel === 'sable-update-latest-version'
  );
  expect(await check?.[1]({ senderFrame: {} })).toBeNull();
  expect(await latest?.[1]({ senderFrame: {} })).toBe('2.1.0');
});

test('a payload feed signed by another key falls back to the installer update', async () => {
  payloadInstall();
  vi.stubGlobal('process', { ...process, platform: 'darwin' });
  const other = generateKeyPairSync('ed25519').privateKey;
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response(signedFeed(other, { platform: 'darwin' }))))
  );
  mocks.checkForUpdates.mockResolvedValue({
    isUpdateAvailable: true,
    updateInfo: { version: '2.1.0' },
  });
  registerUpdater(() => true, payloads);
  const check = mocks.handle.mock.calls.find(([channel]) => channel === 'sable-update-check');
  expect(await check?.[1]({ senderFrame: {} })).toEqual({ version: '2.1.0', notes: undefined });
  expect(mocks.checkForUpdates).toHaveBeenCalled();
});
