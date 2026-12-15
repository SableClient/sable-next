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

test('a provider name the client does not know falls back to the built-in default', () => {
  for (const provider of ['gfycat', 42, '', null]) {
    expect(parseRuntimeConfig({ gifs: { provider } }).gifs.provider).toBeNull();
  }
});

test('a file with no gifs block leaves every gif field unset', () => {
  for (const raw of [null, {}, { gifs: 'no' }]) {
    expect(parseRuntimeConfig(raw).gifs).toEqual({
      provider: null,
      proxyUrl: null,
      klipyApiKey: null,
      tenorApiKey: null,
      giphyApiKey: null,
    });
  }
});

test('values are trimmed, so a stray newline does not reach the gateway check', () => {
  const parsed = parseRuntimeConfig({
    pushNotificationDetails: {
      ...details,
      pushNotifyUrl: ' https://sygnal.example/_matrix/push/v1/notify\n',
    },
  });

  expect(parsed.push?.pushNotifyUrl).toBe('https://sygnal.example/_matrix/push/v1/notify');
});

test('the built-in homeserver list stands in for a config that names none', () => {
  expect(parseRuntimeConfig({}).homeservers).toEqual(BUILT_IN_HOMESERVERS);
  expect(parseRuntimeConfig({ homeserverList: [] }).homeservers).toEqual(BUILT_IN_HOMESERVERS);
  expect(parseRuntimeConfig({ homeserverList: 'matrix.org' }).homeservers).toEqual(
    BUILT_IN_HOMESERVERS
  );
});

test('a listed set replaces the built-in one, first entry leading', () => {
  const { homeservers } = parseRuntimeConfig({
    homeserverList: ['one.example', 'two.example'],
  });

  expect(homeservers.list).toEqual(['one.example', 'two.example']);
  expect(homeservers.default).toBe('one.example');
});

test('the default is chosen by index, as v1 wrote it', () => {
  const { homeservers } = parseRuntimeConfig({
    homeserverList: ['one.example', 'two.example'],
    defaultHomeserver: 1,
  });

  expect(homeservers.default).toBe('two.example');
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

test('a null default leaves the homeserver field empty', () => {
  const { homeservers } = parseRuntimeConfig({
    homeserverList: ['one.example', 'two.example'],
    defaultHomeserver: null,
  });

  expect(homeservers.default).toBe('');
  expect(homeservers.list).toEqual(['one.example', 'two.example']);
});

test('blank and repeated entries are dropped', () => {
  const { homeservers } = parseRuntimeConfig({
    homeserverList: ['one.example', '  ', 'one.example', 42, 'two.example'],
  });

  expect(homeservers.list).toEqual(['one.example', 'two.example']);
});

test('custom servers are allowed unless the config says otherwise', () => {
  expect(parseRuntimeConfig({}).homeservers.allowCustom).toBe(true);
  expect(parseRuntimeConfig({ allowCustomHomeservers: false }).homeservers.allowCustom).toBe(false);
  expect(
    parseRuntimeConfig({ homeserverList: ['one.example'], allowCustomHomeservers: false })
      .homeservers.allowCustom
  ).toBe(false);
});

test('a deployment can select a separate Matrix gateway for UnifiedPush', () => {
  expect(
    parseRuntimeConfig({
      pushNotificationDetails: {
        ...details,
        unifiedPushGatewayUrl: ' https://ntfy.example/_matrix/push/v1/notify ',
      },
    }).push?.unifiedPushGatewayUrl
  ).toBe('https://ntfy.example/_matrix/push/v1/notify');
});

test('reads a deployment-provided built-in push server', () => {
  expect(
    parseRuntimeConfig({
      pushNotificationDetails: {
        ...details,
        unifiedPushEmbeddedServerUrl: ' https://ntfy.example ',
      },
    }).push?.unifiedPushEmbeddedServerUrl
  ).toBe('https://ntfy.example');
});

test('a deployment fallback focus is read, and a blank one is no focus', () => {
  expect(
    parseRuntimeConfig({ calls: { livekitServiceUrl: 'https://livekit.example' } }).calls
      .livekitServiceUrl
  ).toBe('https://livekit.example');

  for (const raw of [{}, { calls: {} }, { calls: 'no' }, { calls: { livekitServiceUrl: '  ' } }]) {
    expect(parseRuntimeConfig(raw).calls.livekitServiceUrl).toBeNull();
  }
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

test('the account switcher is disabled only by an explicit true', () => {
  expect(parseRuntimeConfig({ disableAccountSwitcher: true }).disableAccountSwitcher).toBe(true);

  for (const raw of [null, {}, { disableAccountSwitcher: 'true' }, { disableAccountSwitcher: 1 }]) {
    expect(parseRuntimeConfig(raw).disableAccountSwitcher).toBe(false);
  }
});

test('settings defaults are read only from an object', () => {
  expect(parseRuntimeConfig({ settingsDefaults: { theme: 'dark' } }).settingsDefaults).toEqual({
    theme: 'dark',
  });

  for (const settingsDefaults of [null, 'dark', ['theme'], 42]) {
    expect(parseRuntimeConfig({ settingsDefaults }).settingsDefaults).toEqual({});
  }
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

  test('reads the service and its pinned keys', () => {
    const config = parseRuntimeConfig({
      supporterAwards: { serviceUrl: 'https://awards.example.org/', keys: { '1': key } },
    });

    expect(config.supporter).toEqual({
      serviceUrl: 'https://awards.example.org',
      keys: { '1': key },
    });
  });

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

test('featured explore servers are read from v1 featuredCommunities', () => {
  expect(
    parseRuntimeConfig({ featuredCommunities: { servers: ['a.org', ' a.org ', 3, 'b.org'] } })
      .exploreServers
  ).toEqual(['a.org', 'b.org']);
  expect(parseRuntimeConfig({}).exploreServers).toEqual([]);
});

test('a config with no branding keeps every brand field unset', () => {
  expect(parseRuntimeConfig({}).branding).toEqual({
    appName: null,
    logoUrl: null,
    faviconUrl: null,
    themeUrl: null,
    lightThemeUrl: null,
    darkThemeUrl: null,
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

test('a broken links block does not discard the branding next to it', () => {
  const parsed = parseRuntimeConfig({ links: 'no', branding: { appName: 'Acme' } });

  expect(parsed.branding.appName).toBe('Acme');
  expect(parsed.links).toEqual({
    help: null,
    privacy: null,
    bugReport: null,
    supportRoom: null,
    terms: [],
  });
});

test('links are read with trailing slashes trimmed', () => {
  const { links } = parseRuntimeConfig({
    links: {
      help: 'https://help.example/',
      privacy: 'ftp://privacy.example',
      terms: [{ text: 'Terms', url: 'https://terms.example' }],
      supportRoom: '#help:example.org',
    },
  });

  expect(links).toEqual({
    help: 'https://help.example',
    privacy: null,
    bugReport: null,
    supportRoom: '#help:example.org',
    terms: [{ text: 'Terms', url: 'https://terms.example' }],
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

test('code highlighting grammars come from jsDelivr unless a deployment mirrors or disables them', () => {
  expect(parseRuntimeConfig({}).codeHighlight.grammarsUrl).toBe('https://cdn.jsdelivr.net/npm');
  expect(
    parseRuntimeConfig({ codeHighlight: { grammarsUrl: 'https://mirror.example/npm/' } })
      .codeHighlight.grammarsUrl
  ).toBe('https://mirror.example/npm');
  expect(
    parseRuntimeConfig({ codeHighlight: { grammarsUrl: null } }).codeHighlight.grammarsUrl
  ).toBeNull();
  expect(
    parseRuntimeConfig({ codeHighlight: { grammarsUrl: 'ftp://mirror.example' } }).codeHighlight
      .grammarsUrl
  ).toBe('https://cdn.jsdelivr.net/npm');
});
