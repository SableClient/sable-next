import { afterEach, expect, test } from 'vitest';

import { tolerateUnknownListeners } from './tauri-events.js';

type Internals = { unregisterListener: (event: string, eventId: number) => void };
const host = globalThis as { window?: { __TAURI_EVENT_PLUGIN_INTERNALS__?: Internals } };

afterEach(() => {
  delete host.window;
});

test('outside Tauri it does nothing', () => {
  host.window = {};
  expect(() => {
    tolerateUnknownListeners();
  }).not.toThrow();
});
