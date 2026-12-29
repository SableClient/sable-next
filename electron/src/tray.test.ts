import { EventEmitter } from 'node:events';
import type { BrowserWindow, MenuItemConstructorOptions, NativeImage } from 'electron';
import { beforeEach, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  quit: vi.fn(),
  fail: false,
  menu: [] as MenuItemConstructorOptions[],
  baseIcon: {
    isEmpty: () => false,
    getSize: () => ({ width: 32, height: 32 }),
    toBitmap: () => Buffer.alloc(32 * 32 * 4, 100),
  },
  createFromBitmap: vi.fn((bitmap: Buffer, size: { width: number; height: number }) => ({
    bitmap,
    size,
  })),
}));

vi.mock('electron', () => ({
  app: { quit: mocks.quit },
  nativeImage: {
    createFromPath: () => mocks.baseIcon,
    createFromBitmap: mocks.createFromBitmap,
  },
  Menu: {
    buildFromTemplate: (items: MenuItemConstructorOptions[]) => {
      mocks.menu = items;
      return items;
    },
  },
  Tray: class extends EventEmitter {
    destroy = vi.fn();
    setToolTip = vi.fn();
    setContextMenu = vi.fn();
    setImage = vi.fn();
    constructor(readonly image: NativeImage) {
      super();
      if (mocks.fail) throw new Error('Tray unavailable');
      trayEvents.push(this);
    }
  },
}));

const trayEvents: (EventEmitter & {
  image: NativeImage;
  destroy: ReturnType<typeof vi.fn>;
  setImage: ReturnType<typeof vi.fn>;
})[] = [];

import { closeAction, DesktopTray, hideToTray } from './tray';

function setup(platform: NodeJS.Platform = 'win32') {
  let visible = true;
  let minimized = false;
  const window = {
    isDestroyed: () => false,
    isVisible: () => visible,
    isMinimized: () => minimized,
    show: vi.fn(() => {
      visible = true;
    }),
    hide: vi.fn(() => {
      visible = false;
    }),
    restore: vi.fn(() => {
      minimized = false;
    }),
    focus: vi.fn(),
  };
  const tray = new DesktopTray('/icon.ico', () => window as unknown as BrowserWindow, platform);
  return {
    tray,
    window,
    minimize: () => {
      minimized = true;
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  trayEvents.length = 0;
  mocks.fail = false;
  mocks.menu = [];
});

test.each([
  ['darwin', false, false, 'hide-app'],
  ['darwin', true, false, 'close'],
  ['linux', false, true, 'hide-to-tray'],
  ['linux', false, false, 'close'],
  ['win32', true, true, 'close'],
] as const)(
  'closing the window on %s (quitting %s, closes to tray %s) is %s',
  (platform, quitting, closesToTray, action) => {
    expect(closeAction(platform, quitting, closesToTray)).toBe(action);
  }
);

test('the menu restores a hidden window and Quit exits the app', () => {
  const { tray, window } = setup();
  tray.update(true);
  hideToTray(window as unknown as BrowserWindow);
  mocks.menu[0].click?.(undefined as never, undefined, undefined as never);
  expect(window.show).toHaveBeenCalledOnce();
  mocks.menu[2].click?.(undefined as never, undefined, undefined as never);
  expect(mocks.quit).toHaveBeenCalledOnce();
});

test('disabling the tray reveals a hidden window, and re-enabling creates one icon', () => {
  const { tray, window } = setup();
  tray.update(true);
  tray.update(true);
  expect(trayEvents).toHaveLength(1);
  hideToTray(window as unknown as BrowserWindow);
  expect(tray.update(false)).toBe(false);
  expect(tray.available).toBe(false);
  expect(trayEvents[0].destroy).toHaveBeenCalledOnce();
  expect(window.show).toHaveBeenCalledOnce();
  expect(tray.update(true)).toBe(true);
  expect(trayEvents).toHaveLength(2);
  hideToTray(window as unknown as BrowserWindow);
  tray.destroy();
  expect(tray.available).toBe(false);
  expect(window.isVisible()).toBe(false);
});

test('tray creation failure leaves close/minimize available', () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  mocks.fail = true;
  const { tray } = setup();
  expect(tray.update(true)).toBe(false);
  expect(tray.available).toBe(false);
  error.mockRestore();
});
