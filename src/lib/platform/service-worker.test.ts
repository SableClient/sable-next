// @vitest-environment happy-dom

import { afterEach, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ isTauri: vi.fn() }));

vi.mock('@tauri-apps/api/core', () => ({ isTauri: mocks.isTauri }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

async function load() {
  return import('./service-worker');
}

test('a failed registration resolves rather than hanging on ready', async () => {
  mocks.isTauri.mockReturnValue(false);
  const register = vi.fn().mockRejectedValue(new Error('boom'));
  vi.stubGlobal('navigator', {
    serviceWorker: { register, ready: new Promise<never>(() => undefined) },
  });

  const { activeServiceWorker } = await load();

  await expect(activeServiceWorker()).resolves.toBeUndefined();
});

test('concurrent callers share one registration', async () => {
  mocks.isTauri.mockReturnValue(false);
  const registration = { scope: '/' } as ServiceWorkerRegistration;
  const register = vi.fn().mockResolvedValue(registration);
  vi.stubGlobal('navigator', {
    serviceWorker: { register, ready: Promise.resolve(registration) },
  });

  const { activeServiceWorker, registerServiceWorker } = await load();

  await Promise.all([registerServiceWorker(), activeServiceWorker(), activeServiceWorker()]);

  expect(register).toHaveBeenCalledOnce();
});
