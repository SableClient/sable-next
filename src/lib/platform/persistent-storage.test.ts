import { afterEach, expect, test, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: vi.fn(() => false) }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

async function load(): Promise<typeof import('./persistent-storage')> {
  return import('./persistent-storage');
}

function stubStorage(persisted: boolean, usage: number, quota: number): void {
  vi.stubGlobal('navigator', {
    storage: {
      persisted: vi.fn(() => Promise.resolve(persisted)),
      persist: vi.fn(() => Promise.resolve(persisted)),
      estimate: vi.fn(() => Promise.resolve({ usage, quota })),
    },
  });
}

test('reports storage the browser may evict', async () => {
  stubStorage(false, 1, 100);
  const { storageDegradation } = await load();

  expect(await storageDegradation()).toBe('not-persistent');
});
