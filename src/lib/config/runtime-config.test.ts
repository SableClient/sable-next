import { describe, expect, test } from 'vitest';

import { BUILT_IN_HOMESERVERS, parseRuntimeConfig } from './runtime-config';

const details = {
  pushNotifyUrl: 'https://sygnal.example/_matrix/push/v1/notify',
  vapidPublicKey: 'key',
  webPushAppID: 'moe.sable.app.sygnal',
};

test('a full block is read, with the native app id optional', () => {
  expect(parseRuntimeConfig({ pushNotificationDetails: details }).push).toEqual({
    ...details,
    nativePushAppID: null,
  });

  expect(
    parseRuntimeConfig({
      pushNotificationDetails: { ...details, nativePushAppID: 'moe.sable.client.android' },
    }).push?.nativePushAppID
  ).toBe('moe.sable.client.android');
});

test('a block missing any of the three a subscription needs registers nothing', () => {
  for (const absent of ['pushNotifyUrl', 'vapidPublicKey', 'webPushAppID'] as const) {
    expect(
      parseRuntimeConfig({ pushNotificationDetails: { ...details, [absent]: '  ' } }).push
    ).toBeNull();

    const rest = Object.fromEntries(Object.entries(details).filter(([field]) => field !== absent));
    expect(parseRuntimeConfig({ pushNotificationDetails: rest }).push).toBeNull();
  }
});

test('invalid optional push fields do not discard the required subscription details', () => {
  expect(
    parseRuntimeConfig({
      pushNotificationDetails: {
        ...details,
        nativePushAppID: [],
        iosPushAppID: 42,
        unifiedPushEmbeddedServerUrl: ' ',
        unifiedPushGatewayUrl: {},
      },
    }).push
  ).toEqual({ ...details, nativePushAppID: null });
});

test('a file a deployment broke leaves push unregistered without throwing', () => {
  for (const raw of [null, undefined, 'not an object', 42, {}, { pushNotificationDetails: 'no' }]) {
    expect(parseRuntimeConfig(raw).push).toBeNull();
  }
});

test('a gifs block is read on its own, so a broken push block does not hide it', () => {
  const parsed = parseRuntimeConfig({
    pushNotificationDetails: 'no',
    gifs: { provider: 'giphy', proxyUrl: ' gifs.example ', giphyApiKey: 'key' },
  });

  expect(parsed.push).toBeNull();
  expect(parsed.gifs).toEqual({
    provider: 'giphy',
    proxyUrl: 'gifs.example',
    klipyApiKey: null,
    tenorApiKey: null,
    giphyApiKey: 'key',
  });
});

test('the built-in homeserver list stands in for a config that names none', () => {
  expect(parseRuntimeConfig({}).homeservers).toEqual(BUILT_IN_HOMESERVERS);
  expect(parseRuntimeConfig({ homeserverList: [] }).homeservers).toEqual(BUILT_IN_HOMESERVERS);
  expect(parseRuntimeConfig({ homeserverList: 'matrix.org' }).homeservers).toEqual(
    BUILT_IN_HOMESERVERS
  );
});

test('an index outside the list leaves the leading entry in place', () => {
  for (const defaultHomeserver of [2, -1, 1.5, 'first']) {
    const { homeservers } = parseRuntimeConfig({
      homeserverList: ['one.example', 'two.example'],
      defaultHomeserver,
    });

    expect(homeservers.default, `index ${String(defaultHomeserver)}`).toBe('one.example');
  }
});

test('custom servers are allowed unless the config says otherwise', () => {
  expect(parseRuntimeConfig({}).homeservers.allowCustom).toBe(true);
  expect(parseRuntimeConfig({ allowCustomHomeservers: false }).homeservers.allowCustom).toBe(false);
  expect(
    parseRuntimeConfig({ homeserverList: ['one.example'], allowCustomHomeservers: false })
      .homeservers.allowCustom
  ).toBe(false);
});

test('search sharing reads STUN servers and falls back to the Sable server', () => {
  expect(parseRuntimeConfig({}).searchSharing.stunServers).toEqual(['stun:stun.sable.moe:3478']);
  expect(
    parseRuntimeConfig({ searchSharing: { stunServers: ['stun:stun.example:3478'] } }).searchSharing
      .stunServers
  ).toEqual(['stun:stun.example:3478']);
  expect(
    parseRuntimeConfig({ searchSharing: { stunServers: [] } }).searchSharing.stunServers
  ).toEqual([]);
  expect(
    parseRuntimeConfig({ searchSharing: { stunServers: ['https://example'] } }).searchSharing
      .stunServers
  ).toEqual(['stun:stun.sable.moe:3478']);
});

test('password fields stay visible unless the deployment hides them outright', () => {
  expect(parseRuntimeConfig({}).hideUsernamePasswordFields).toBe(false);
  expect(
    parseRuntimeConfig({ hideUsernamePasswordFields: 'true' }).hideUsernamePasswordFields
  ).toBe(false);
  expect(parseRuntimeConfig({ hideUsernamePasswordFields: true }).hideUsernamePasswordFields).toBe(
    true
  );
});

describe('supporterAwards', () => {
  const key = 'MQEJebxUXHl9QvvnB0uO11dAx6hlaqTe2hq/NadRjVk';

  test('is off without a service or without a usable key', () => {
    expect(parseRuntimeConfig({}).supporter).toBeNull();
    expect(parseRuntimeConfig({ supporterAwards: { keys: { '1': key } } }).supporter).toBeNull();
    expect(
      parseRuntimeConfig({ supporterAwards: { serviceUrl: 'https://awards.example.org' } })
        .supporter
    ).toBeNull();
    expect(
      parseRuntimeConfig({
        supporterAwards: { serviceUrl: 'https://awards.example.org', keys: { '1': 'short' } },
      }).supporter
    ).toBeNull();
    expect(
      parseRuntimeConfig({
        supporterAwards: { serviceUrl: 'awards.example.org', keys: { '1': key } },
      }).supporter
    ).toBeNull();
  });

  test('drops a malformed key and keeps the good one', () => {
    const config = parseRuntimeConfig({
      supporterAwards: { serviceUrl: 'https://awards.example.org', keys: { '1': key, '2': 'bad' } },
    });

    expect(config.supporter?.keys).toEqual({ '1': key });
  });
});

test('brand assets accept site paths and http urls, nothing else', () => {
  const { branding } = parseRuntimeConfig({
    branding: {
      appName: ' Acme Chat ',
      logoUrl: '/branding/logo.svg',
      faviconUrl: 'https://cdn.example/favicon.png',
      themeUrl: 'javascript:alert(1)',
      darkThemeUrl: '/branding/dark.sable.css',
    },
  });

  expect(branding).toEqual({
    appName: 'Acme Chat',
    logoUrl: '/branding/logo.svg',
    faviconUrl: 'https://cdn.example/favicon.png',
    themeUrl: null,
    lightThemeUrl: null,
    darkThemeUrl: '/branding/dark.sable.css',
  });
});

test('auth policy falls back field by field', () => {
  expect(
    parseRuntimeConfig({
      auth: { ssoRedirect: 'always', disableRegistration: true, deviceDisplayName: 'Acme web' },
    }).auth
  ).toEqual({
    ssoRedirect: null,
    disableRegistration: true,
    logoutRedirectUrl: null,
    deviceDisplayName: 'Acme web',
  });
});
