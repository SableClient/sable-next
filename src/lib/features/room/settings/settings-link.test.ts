import { expect, test } from 'vitest';

import { buildSettingsLink, parseSettingsLink } from './settings-link';

const APP = 'https://sable.example';

test.each([
  ['https://sable.example/settings/timeline', { section: 'timeline' }],
  ['https://sable.example/settings/timeline/', { section: 'timeline' }],
  [
    'https://sable.example/settings/timeline?focus=hide-read-receipts',
    { section: 'timeline', focus: 'hide-read-receipts' },
  ],
  ['https://sable.example/settings/devices', { section: 'devices' }],
])('parses same-origin %s', (href, expected) => {
  expect(parseSettingsLink(href, APP)).toEqual(expected);
});

test.each([
  ['sounds', 'notifications'],
  ['sync', 'account'],
  ['time', 'language'],
])('a link to the merged %s page opens %s', (legacy, section) => {
  expect(parseSettingsLink(`${APP}/settings/${legacy}`, APP)).toEqual({ section });
});

test('another deployment needs the action marker', () => {
  const href = 'https://other.example/settings/timeline';
  expect(parseSettingsLink(href, APP)).toBeNull();
  expect(parseSettingsLink(`${href}?moe.sable.client.action=settings`, APP)).toEqual({
    section: 'timeline',
  });
});

test("reads v1's hash routing", () => {
  expect(
    parseSettingsLink(
      'https://v1.example/#/settings/privacy?focus=send-read-receipts&moe.sable.client.action=settings',
      APP
    )
  ).toEqual({ section: 'privacy', focus: 'send-read-receipts' });
});

test('a focus id that moved sections resolves to the section that owns it', () => {
  expect(
    parseSettingsLink('https://sable.example/settings/appearance?focus=hide-read-receipts', APP)
  ).toEqual({ section: 'timeline', focus: 'hide-read-receipts' });
});

test.each([
  [APP, APP],
  ['http://localhost:3000', 'http://localhost:3000'],
  ['tauri://localhost', 'https://app.sable.moe'],
  ['sable-app://app', 'https://app.sable.moe'],
  ['http://tauri.localhost', 'https://app.sable.moe'],
  ['https://tauri.localhost', 'https://app.sable.moe'],
])('builds a shareable settings link from %s', (origin, linkOrigin) => {
  const href = buildSettingsLink(origin, 'timeline', 'hide-read-receipts');
  expect(href).toBe(
    `${linkOrigin}/settings/timeline?focus=hide-read-receipts&moe.sable.client.action=settings`
  );
  expect(parseSettingsLink(href, 'https://elsewhere.example')).toEqual({
    section: 'timeline',
    focus: 'hide-read-receipts',
  });
});
