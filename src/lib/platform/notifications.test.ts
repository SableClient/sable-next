// @vitest-environment happy-dom

import { afterEach, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ isTauri: vi.fn(), osType: vi.fn(), invoke: vi.fn() }));

vi.mock('@tauri-apps/api/core', () => ({ isTauri: mocks.isTauri, invoke: mocks.invoke }));
vi.mock('@tauri-apps/plugin-os', () => ({ type: mocks.osType }));

import { registerNativePushConfig, unregisterNativePushConfig } from './push';

import { deliversNativePush, deliversWebPush } from './notifications';

afterEach(() => {
  vi.unstubAllGlobals();
});

// Subscribing to the undefined `navigator.serviceWorker` is what crashed iOS.
test('a webview without a service worker takes no web push', () => {
  mocks.isTauri.mockReturnValue(false);

  vi.stubGlobal('navigator', {});
  expect(deliversWebPush()).toBe(false);

  vi.stubGlobal('navigator', { serviceWorker: {} });
  vi.stubGlobal('PushManager', function PushManager() {});
  expect(deliversWebPush()).toBe(true);
});

test('a mobile build registers a native pusher and a plain browser does not', () => {
  mocks.isTauri.mockReturnValue(true);
  mocks.osType.mockReturnValue('android');
  expect(deliversNativePush()).toBe(true);

  mocks.isTauri.mockReturnValue(false);
  expect(deliversNativePush()).toBe(false);
});

test('forwards the built-in server and account through the native command', async () => {
  mocks.isTauri.mockReturnValue(true);
  mocks.osType.mockReturnValue('android');
  await registerNativePushConfig({
    gatewayUrl: 'https://push.example/_matrix/push/v1/notify',
    vapidKey: 'key',
    webAppId: 'web',
    nativeAppId: 'android',
    embeddedGatewayUrl: 'https://ntfy.example',
    eventIdOnly: false,
    userId: '@alice:example.org',
    deviceId: 'DEVICE',
    accounts: [{ userId: '@bob:example.org', deviceId: 'OTHER' }],
  });
  expect(mocks.invoke).toHaveBeenLastCalledWith('register_push', {
    config: {
      gateway_url: 'https://push.example/_matrix/push/v1/notify',
      gateway_override: false,
      vapid_key: 'key',
      web_app_id: 'web',
      native_app_id: 'android',
      ios_app_id: null,
      unified_push_gateway_url: null,
      embedded_gateway_url: 'https://ntfy.example',
      provider: 'auto',
      user_id: '@alice:example.org',
      device_id: 'DEVICE',
      event_id_only: false,
      accounts: [{ user_id: '@bob:example.org', device_id: 'OTHER' }],
    },
  });
});

test('unregisters only the supplied account and device', async () => {
  mocks.isTauri.mockReturnValue(true);
  mocks.osType.mockReturnValue('android');

  await unregisterNativePushConfig({ user_id: '@alice:example.org', device_id: 'DEVICE' });

  expect(mocks.invoke).toHaveBeenLastCalledWith('unregister_push', {
    userId: '@alice:example.org',
    deviceId: 'DEVICE',
  });
});
