import { expect, test } from 'vitest';
import { migrateSettings, SETTINGS_SCHEMA } from './migrations.js';

test('runs every step for a payload with no schema', () => {
  expect(migrateSettings({ fontScale: 'large', desktopNotifications: false }, undefined)).toEqual({
    fontScale: 'large',
    desktopNotifications: false,
    pageZoom: 1.125,
    systemNotifications: false,
  });
});

test('skips steps at or below the stored schema', () => {
  const stored = { fontScale: 'large', desktopNotifications: false };

  expect(migrateSettings(stored, SETTINGS_SCHEMA)).toBe(stored);
});

test('treats a malformed schema as none', () => {
  expect(migrateSettings({ fontScale: 'huge' }, 'two')).toMatchObject({ pageZoom: 1.5 });
  expect(migrateSettings({ fontScale: 'huge' }, -3)).toMatchObject({ pageZoom: 1.5 });
});

test('does not mutate its input', () => {
  const stored = { fontScale: 'large' };
  migrateSettings(stored, 0);

  expect(stored).toEqual({ fontScale: 'large' });
});

test.each([
  ['off', false],
  ['room', true],
  ['account', true],
])('turns the %s latching scope into keep after shorthand %s', (personaLatching, expected) => {
  expect(migrateSettings({ personaLatching }, 2)).toEqual({ personaKeepAfterShorthand: expected });
});

test('splits video acceleration into encode and decode', () => {
  expect(migrateSettings({ hardwareVideoAcceleration: false }, 3)).toEqual({
    hardwareVideoEncode: false,
    hardwareVideoDecode: false,
  });
});

test('an old double tap switch turned off keeps double tap doing nothing', () => {
  expect(migrateSettings({ doubleTapReact: false }, 4)).toEqual({ doubleTapAction: 'none' });
  expect(migrateSettings({ doubleTapReact: true }, 4)).toEqual({});
  expect(migrateSettings({ doubleTapReact: false, doubleTapAction: 'reply' }, 4)).toEqual({
    doubleTapAction: 'reply',
  });
});

test('an old member list swipe keeps long swipes on the member list', () => {
  expect(migrateSettings({ messageSwipeAction: 'members' }, 4)).toEqual({
    messageSwipeAction: 'members',
    messageLongSwipeAction: 'none',
  });
  const reply = { messageSwipeAction: 'reply' };
  expect(migrateSettings(reply, 4)).toBe(reply);
});
