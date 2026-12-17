import { afterEach, expect, test } from 'vitest';

import { DEFAULTS } from '#lib/settings/definitions.js';
import { preferences, setPreference } from '#lib/settings/preferences.svelte.js';
import { streamerMode } from './streamer-mode.svelte.js';

afterEach(() => {
  for (const key of [
    'streamerMode',
    'streamerModeAuto',
    'streamerHidePersonalInfo',
    'streamerNotifications',
    'streamerMuteSounds',
  ] as const)
    setPreference(key, DEFAULTS[key] as never);
  streamerMode.setCaptureApp(false);
  streamerMode.setCallShare(false);
});

test('is off until it is switched on or detected', () => {
  expect(streamerMode.active).toBe(false);
  expect(streamerMode.notifications).toBe('show');
  expect(streamerMode.hidesPersonalInfo).toBe(false);
  expect(streamerMode.mutesSounds).toBe(false);
});

test('turns on while a capture app runs and off again when it quits', () => {
  streamerMode.setCaptureApp(true);
  expect(streamerMode.active).toBe(true);
  expect(streamerMode.automatic).toBe(true);
  streamerMode.setCaptureApp(false);
  expect(streamerMode.active).toBe(false);
});

test('turns on while sharing the screen in a call', () => {
  streamerMode.setCallShare(true);
  expect(streamerMode.active).toBe(true);
  streamerMode.setCallShare(false);
  expect(streamerMode.active).toBe(false);
});

test('stays on when a manual switch-on outlives the automatic signal', () => {
  setPreference('streamerMode', true);
  streamerMode.setCaptureApp(true);
  expect(streamerMode.automatic).toBe(false);
  streamerMode.setCaptureApp(false);
  expect(streamerMode.active).toBe(true);
  expect(preferences.streamerMode).toBe(true);
});

test('ignores the automatic signals when auto-detect is off', () => {
  setPreference('streamerModeAuto', false);
  streamerMode.setCaptureApp(true);
  streamerMode.setCallShare(true);
  expect(streamerMode.active).toBe(false);
  setPreference('streamerMode', true);
  expect(streamerMode.active).toBe(true);
});

test('never writes the manual switch when an automatic signal changes', () => {
  streamerMode.setCaptureApp(true);
  streamerMode.setCaptureApp(false);
  expect(preferences.streamerMode).toBe(false);
});

test('applies each sub-option only while active', () => {
  setPreference('streamerNotifications', 'suppress');
  expect(streamerMode.notifications).toBe('show');
  setPreference('streamerMode', true);
  expect(streamerMode.notifications).toBe('suppress');
  expect(streamerMode.hidesPersonalInfo).toBe(true);
  expect(streamerMode.mutesSounds).toBe(true);
  setPreference('streamerHidePersonalInfo', false);
  setPreference('streamerMuteSounds', false);
  expect(streamerMode.hidesPersonalInfo).toBe(false);
  expect(streamerMode.mutesSounds).toBe(false);
});

test('toggle flips the manual switch only', () => {
  streamerMode.setCaptureApp(true);
  streamerMode.toggle();
  expect(preferences.streamerMode).toBe(true);
  streamerMode.toggle();
  expect(preferences.streamerMode).toBe(false);
  expect(streamerMode.active).toBe(true);
});
