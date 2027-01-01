import { beforeEach, expect, test, vi } from 'vitest';

const { app, window, updater } = vi.hoisted(() => {
  const target = () => ({
    setProxy: vi.fn(() => Promise.resolve()),
    closeAllConnections: vi.fn(() => Promise.resolve()),
  });
  return { app: target(), window: target(), updater: target() };
});
vi.mock('electron', () => ({ app, session: { defaultSession: window } }));
vi.mock('electron-updater', () => ({ autoUpdater: { netSession: updater } }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
});

test('no saved proxy leaves the proxy Chromium picked', async () => {
  const { setWindowProxy } = await import('./network-proxy');
  await setWindowProxy(null);
  expect(window.setProxy).not.toHaveBeenCalled();
});

test('the window, the updater and the app all use the proxy, and drop direct connections', async () => {
  const { setWindowProxy } = await import('./network-proxy');
  await setWindowProxy('http://127.0.0.1:4000');
  for (const target of [app, window, updater]) {
    expect(target.setProxy).toHaveBeenCalledWith({ proxyRules: 'http://127.0.0.1:4000' });
  }
  expect(window.closeAllConnections).toHaveBeenCalled();
  expect(updater.closeAllConnections).toHaveBeenCalled();
});

test('removing the proxy returns to the system settings', async () => {
  const { setWindowProxy } = await import('./network-proxy');
  await setWindowProxy('http://127.0.0.1:4000');
  await setWindowProxy(null);
  expect(window.setProxy).toHaveBeenLastCalledWith({ mode: 'system' });
});
