import 'fake-indexeddb/auto';

import { openDB } from 'idb';
import { afterEach, expect, test, vi } from 'vitest';

import { deleteAccountWebStorage, resetWebStorage } from './session-storage.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

type Stores = Record<string, Record<string, unknown>>;

const STATE: Stores = {
  room_info: { '!room:example.org': 'cached room' },
  custom: {
    marker: 'cached',
    'sable.search.rooms': '["!room:example.org"]',
    'sable.search.chunk.!room:example.org.0': 'older documents',
    'sable.search.crawl': 'older-page',
    'sliding_sync_store::room-list': 'stale',
  },
};
const CRYPTO: Stores = {
  core: { 'sliding_sync_store::room-list': 'position', 'olm-account': 'kept' },
};

async function createDatabase(name: string, stores: Stores): Promise<void> {
  const database = await openDB(name, 1, {
    upgrade(upgraded) {
      for (const [store, records] of Object.entries(stores)) {
        const created = upgraded.createObjectStore(store);
        for (const [key, value] of Object.entries(records)) void created.put(value, key);
      }
    },
  });
  database.close();
}

async function readStore(name: string, store: string): Promise<Record<string, unknown>> {
  const database = await openDB(name);
  const [keys, values] = await Promise.all([database.getAllKeys(store), database.getAll(store)]);
  database.close();
  return Object.fromEntries(
    keys.map((key, index): [string, unknown] => [key as string, values[index]])
  );
}

async function stubIndexedDB(existing: string[] | null): Promise<string[]> {
  const factory = new IDBFactory();
  vi.stubGlobal('indexedDB', factory);
  for (const name of existing ?? []) {
    if (name.endsWith('::matrix-sdk-state')) await createDatabase(name, STATE);
    else if (name.endsWith('::matrix-sdk-crypto')) await createDatabase(name, CRYPTO);
    else await createDatabase(name, {});
  }
  if (existing === null) Object.defineProperty(factory, 'databases', { value: undefined });
  const deleted: string[] = [];
  const deleteDatabase = factory.deleteDatabase.bind(factory);
  vi.spyOn(factory, 'deleteDatabase').mockImplementation((name) => {
    deleted.push(name);
    return deleteDatabase(name);
  });
  return deleted;
}

test('removes the rebuildable stores but keeps the session, crypto stores and search index', async () => {
  const deleted = await stubIndexedDB([
    'sable-next-session',
    'sable-next-account-a1',
    'sable-next-account-a1::matrix-sdk-state',
    'sable-next-account-a1::event_cache',
    'sable-next-account-a1::media',
    'sable-next-account-a1::sable-search',
    'sable-next-account-a1::matrix-sdk-crypto',
    'sable-next-account-a1::matrix-sdk-crypto-meta',
    'unrelated-database',
  ]);

  await resetWebStorage();

  expect(deleted).toEqual([
    'sable-next-account-a1',
    'sable-next-account-a1::event_cache',
    'sable-next-account-a1::media',
  ]);
});

test('clears the HTTP caches too', async () => {
  await stubIndexedDB([]);
  const cleared: string[] = [];
  vi.stubGlobal('caches', {
    keys: () => Promise.resolve(['sable-media', 'workbox-precache']),
    delete: (name: string) => {
      cleared.push(name);
      return Promise.resolve(true);
    },
  });

  await resetWebStorage();

  expect(cleared).toEqual(['sable-media', 'workbox-precache']);
});

test('keeps the model the service worker cached for its own build', async () => {
  await stubIndexedDB([]);
  const cleared: string[] = [];
  vi.stubGlobal('caches', {
    keys: () => Promise.resolve(['sable-media', 'sable-model-2.3.8']),
    delete: (name: string) => {
      cleared.push(name);
      return Promise.resolve(true);
    },
  });

  await resetWebStorage();

  expect(cleared).toEqual(['sable-media']);
});

test('derives every account store when database listing is unavailable', async () => {
  const deleted = await stubIndexedDB(null);

  await resetWebStorage(['a1']);

  expect(deleted).toEqual([
    'sable-next',
    'sable-next::event_cache',
    'sable-next::media',
    'sable-next-account-a1',
    'sable-next-account-a1::event_cache',
    'sable-next-account-a1::media',
  ]);
});

test('keeps legacy search documents and checkpoints in the SDK state database', async () => {
  const name = 'sable-next-account-a1::matrix-sdk-state';
  const deleted = await stubIndexedDB([name]);

  await resetWebStorage(['a1']);

  expect(deleted).toEqual([]);
  expect(await readStore(name, 'room_info')).toEqual({});
  expect(await readStore(name, 'custom')).toEqual({
    'sable.search.rooms': '["!room:example.org"]',
    'sable.search.chunk.!room:example.org.0': 'older documents',
    'sable.search.crawl': 'older-page',
  });
});

test('lists unconverted legacy rooms before clearing their cached membership', async () => {
  const name = 'sable-next-account-a1::matrix-sdk-state';
  await stubIndexedDB([]);
  await createDatabase(name, {
    room_info: { '!room:example.org': 'cached room' },
    custom: {
      'sable.search.rooms': Array.from(zlibSync(new TextEncoder().encode('["!room:example.org"]'))),
      'sable.search.documents.!legacy:example.org': 'legacy documents',
    },
  });

  await resetWebStorage(['a1']);

  expect(await readStore(name, 'room_info')).toEqual({});
  const custom = await readStore(name, 'custom');
  expect(custom['sable.search.documents.!legacy:example.org']).toBe('legacy documents');
  expect(
    JSON.parse(new TextDecoder().decode(Uint8Array.from(custom['sable.search.rooms'] as number[])))
  ).toEqual(['!room:example.org', '!legacy:example.org']);
});

test('drops the sliding sync position the crypto store keeps', async () => {
  const name = 'sable-next-account-a1::matrix-sdk-crypto';
  await stubIndexedDB(['sable-next-account-a1::matrix-sdk-state', name]);

  await resetWebStorage();

  expect(await readStore(name, 'core')).toEqual({ 'olm-account': 'kept' });
});

test('does not create the databases it only meant to clear', async () => {
  await stubIndexedDB(null);

  await resetWebStorage(['a1']);

  expect(await IDBFactory.prototype.databases.call(indexedDB)).toEqual([]);
});

test('deletes every store of the signed-out account, crypto included', async () => {
  const deleted = await stubIndexedDB([
    'sable-next-session',
    'sable-next',
    'sable-next-account-a1',
    'sable-next-account-a1::matrix-sdk-state',
    'sable-next-account-a1::event_cache',
    'sable-next-account-a1::media',
    'sable-next-account-a1::sable-search',
    'sable-next-account-a1::matrix-sdk-crypto',
    'sable-next-account-a1::matrix-sdk-crypto-meta',
    'sable-next-account-a10::matrix-sdk-state',
    'sable-next-account-a2::matrix-sdk-crypto',
  ]);

  await deleteAccountWebStorage('a1');

  expect(deleted).toEqual([
    'sable-next-account-a1',
    'sable-next-account-a1::matrix-sdk-state',
    'sable-next-account-a1::event_cache',
    'sable-next-account-a1::media',
    'sable-next-account-a1::sable-search',
    'sable-next-account-a1::matrix-sdk-crypto',
    'sable-next-account-a1::matrix-sdk-crypto-meta',
  ]);
});

test('derives the account stores when database listing is unavailable', async () => {
  const deleted = await stubIndexedDB(null);

  await deleteAccountWebStorage('a1');

  expect(deleted).toEqual([
    'sable-next-account-a1',
    'sable-next-account-a1::matrix-sdk-state',
    'sable-next-account-a1::event_cache',
    'sable-next-account-a1::media',
    'sable-next-account-a1::sable-search',
    'sable-next-account-a1::matrix-sdk-crypto',
    'sable-next-account-a1::matrix-sdk-crypto-meta',
  ]);
});
import { zlibSync } from 'fflate';
