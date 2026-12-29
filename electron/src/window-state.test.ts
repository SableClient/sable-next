import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';

import {
  readWindowState,
  sanitizeWindowState,
  windowStateOnScreen,
  writeWindowState,
  type WindowState,
} from './window-state';

let root: string;
let path: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'sable-window-state-'));
  path = join(root, 'window-state.json');
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const saved: WindowState = {
  x: 100,
  y: 80,
  width: 1280,
  height: 800,
  maximized: true,
  fullscreen: false,
};

test('round-trips the saved state', () => {
  writeWindowState(path, saved);
  expect(readWindowState(path)).toEqual(saved);
});

test('treats a missing or corrupt file as no saved state', () => {
  expect(readWindowState(path)).toBeUndefined();
  writeFileSync(path, 'not json');
  expect(readWindowState(path)).toBeUndefined();
});

test('rejects unusable bounds', () => {
  expect(sanitizeWindowState(null)).toBeUndefined();
  expect(sanitizeWindowState({ ...saved, width: 0 })).toBeUndefined();
  expect(sanitizeWindowState({ ...saved, height: -1 })).toBeUndefined();
  expect(sanitizeWindowState({ ...saved, x: 'left' })).toBeUndefined();
  expect(sanitizeWindowState({ ...saved, y: Number.NaN })).toBeUndefined();
  expect(sanitizeWindowState({ ...saved, width: Number.POSITIVE_INFINITY })).toBeUndefined();
  expect(sanitizeWindowState({ ...saved, height: 0.4 })).toBeUndefined();
});

test('ignores a window that is entirely off screen', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1080 };
  const offScreen: WindowState = {
    ...saved,
    x: 2500,
    y: 100,
    width: 1000,
    height: 700,
  };
  expect(windowStateOnScreen(offScreen, [area])).toBeUndefined();
});

test('clamps a window that hangs off the edge of its display', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1080 };
  expect(
    windowStateOnScreen({ ...saved, x: 1800, y: 1000, width: 1280, height: 800 }, [area])
  ).toEqual({ ...saved, x: 640, y: 280 });
});
