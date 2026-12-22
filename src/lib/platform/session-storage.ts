import { openDB, type IDBPDatabase } from 'idb';

const DATABASE_NAME = 'sable-next-session';
const DATABASE_VERSION = 1;
const STORE_NAME = 'session';
const SESSION_KEY = 'current';
const SEALING_KEY = 'sealing-key';

const APP_DATABASE_PREFIX = 'sable-next';
const ACCOUNT_STORE_INFIX = '-account-';
const CACHE_DATABASE_SUFFIXES = ['', '::matrix-sdk-state', '::event_cache', '::media'];
const SEARCH_DATABASE_SUFFIX = '::sable-search';
const STATE_DATABASE_SUFFIX = '::matrix-sdk-state';
const SEARCH_KEY_PREFIX = 'sable.search.';
const LEGACY_SEARCH_KEY_PREFIX = `${SEARCH_KEY_PREFIX}documents.`;
const SEARCH_ROOMS_KEY = `${SEARCH_KEY_PREFIX}rooms`;
const CRYPTO_DATABASE_SUFFIX = '::matrix-sdk-crypto';
const CRYPTO_META_DATABASE_SUFFIX = '::matrix-sdk-crypto-meta';
const ACCOUNT_DATABASE_SUFFIXES = [
  ...CACHE_DATABASE_SUFFIXES,
  SEARCH_DATABASE_SUFFIX,
  CRYPTO_DATABASE_SUFFIX,
  CRYPTO_META_DATABASE_SUFFIX,
];
const CRYPTO_CORE_STORE = 'core';
const SLIDING_SYNC_KEY_PREFIX = 'sliding_sync_store::';

let databasePromise: Promise<IDBPDatabase> | undefined;

function openDatabase(): Promise<IDBPDatabase> {
  databasePromise ??= openDB(DATABASE_NAME, DATABASE_VERSION, {
    upgrade(database) {
      if (!database.objectStoreNames.contains(STORE_NAME)) database.createObjectStore(STORE_NAME);
    },
    blocking() {
      const closing = databasePromise;
      databasePromise = undefined;
      void closing?.then((database) => {
        database.close();
      });
    },
  });
  return databasePromise;
}

async function readRecord(key: string): Promise<unknown> {
  return (await openDatabase()).get(STORE_NAME, key);
}

interface Sealed {
  iv: Uint8Array<ArrayBuffer>;
  data: ArrayBuffer;
}

function isSealed(value: unknown): value is Sealed {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Sealed).iv instanceof Uint8Array &&
    (value as Sealed).data instanceof ArrayBuffer
  );
}

let sealingKey: Promise<CryptoKey | null> | undefined;

// Only keeps the raw key from being exported. Same-origin scripts can still use it, and the
// browser keeps it beside the data it seals, so anyone holding the profile can read both.
// Null when WebKit's shared worker cannot store a CryptoKey: Safari keeps the session unsealed.
function loadSealingKey(): Promise<CryptoKey | null> {
  sealingKey ??= (async () => {
    const saved = await readRecord(SEALING_KEY);
    if (saved instanceof CryptoKey) return saved;
    const key = await globalThis.crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
    // Another context may have saved its key first: theirs wins.
    try {
      await (await openDatabase()).add(STORE_NAME, key, SEALING_KEY);
    } catch (error) {
      if (!(error instanceof DOMException)) throw error;
      if (error.name === 'DataCloneError') return null;
      if (error.name !== 'ConstraintError') throw error;
    }
    const kept = await readRecord(SEALING_KEY);
    if (!(kept instanceof CryptoKey)) throw new Error('Could not keep the session sealing key');
    return kept;
  })().catch((error: unknown) => {
    sealingKey = undefined;
    throw asError(error);
  });
  return sealingKey;
}

async function seal(bytes: Uint8Array<ArrayBuffer>): Promise<Sealed | Uint8Array> {
  const key = await loadSealingKey();
  if (!key) return bytes;
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const data = await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes);
  return { iv, data };
}

function toBytes(value: unknown): Uint8Array | null {
  if (value == null) return null;
  if (value instanceof Uint8Array) return new Uint8Array(value);
  if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0));
  throw new TypeError('Session database returned an unsupported value');
}

function asError(cause: unknown): Error {
  return cause instanceof Error ? cause : new Error(String(cause));
}

export async function loadSession(): Promise<Uint8Array | null> {
  const value = await readRecord(SESSION_KEY);
  if (isSealed(value)) {
    try {
      const key = await loadSealingKey();
      if (!key) {
        console.warn('The saved session can no longer be opened; signing out');
        return null;
      }
      return new Uint8Array(
        await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv: value.iv }, key, value.data)
      );
    } catch (error) {
      if (error instanceof DOMException && error.name === 'OperationError') {
        console.warn('The saved session can no longer be opened; signing out');
        return null;
      }
      throw asError(error);
    }
  }
  const bytes = toBytes(value);
  if (bytes) await saveSession(bytes);
  return bytes;
}

export async function saveSession(bytes: Uint8Array): Promise<void> {
  // Copy the WASM-owned bytes before sealing yields to the event loop.
  const value = await seal(Uint8Array.from(bytes));
  await (await openDatabase()).put(STORE_NAME, value, SESSION_KEY);
}

export async function clearSession(): Promise<void> {
  await (await openDatabase()).delete(STORE_NAME, SESSION_KEY);
}

function deleteDatabase(name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = globalThis.indexedDB.deleteDatabase(name);
    request.onsuccess = () => {
      resolve();
    };
    request.onerror = () => {
      reject(request.error ?? new Error(`Could not delete ${name}`));
    };
  });
}

function storeIds(accountIds: readonly string[]): string[] {
  return [
    APP_DATABASE_PREFIX,
    ...accountIds.map((id) => `${APP_DATABASE_PREFIX}${ACCOUNT_STORE_INFIX}${id}`),
  ];
}

function derivedNames(ids: readonly string[], suffixes: readonly string[]): string[] {
  return ids.flatMap((id) => suffixes.map((suffix) => `${id}${suffix}`));
}

function isAppDatabase(name: string | undefined): name is string {
  return name !== undefined && name.startsWith(APP_DATABASE_PREFIX) && name !== DATABASE_NAME;
}

async function listedDatabaseNames(): Promise<string[] | null> {
  if (typeof globalThis.indexedDB.databases !== 'function') return null;

  try {
    const listed = await globalThis.indexedDB.databases();
    return listed.map((database) => database.name).filter(isAppDatabase);
  } catch {
    return null;
  }
}

function openExistingDatabase(name: string): Promise<IDBDatabase | null> {
  return new Promise((resolve, reject) => {
    const request = globalThis.indexedDB.open(name);

    request.onupgradeneeded = () => {
      request.transaction?.abort();
    };
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      if (request.error?.name === 'AbortError') {
        resolve(null);
        return;
      }
      reject(request.error ?? new Error(`Could not open ${name}`));
    };
  });
}

async function clearSlidingSyncPosition(name: string): Promise<void> {
  const database = await openExistingDatabase(name);
  if (!database) return;

  try {
    if (!database.objectStoreNames.contains(CRYPTO_CORE_STORE)) return;

    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction(CRYPTO_CORE_STORE, 'readwrite');
      tx.objectStore(CRYPTO_CORE_STORE).delete(
        IDBKeyRange.bound(SLIDING_SYNC_KEY_PREFIX, `${SLIDING_SYNC_KEY_PREFIX}\uffff`)
      );
      tx.oncomplete = () => {
        resolve();
      };
      tx.onerror = () => {
        reject(tx.error ?? new Error(`Could not clear the sliding sync position in ${name}`));
      };
      tx.onabort = () => {
        reject(tx.error ?? new Error(`Could not clear the sliding sync position in ${name}`));
      };
    });
  } finally {
    database.close();
  }
}

async function clearHttpCaches(): Promise<void> {
  const storage = 'caches' in globalThis ? globalThis.caches : undefined;
  if (!storage) return;

  const names = await storage.keys();
  // The service worker reads its model from there until its replacement activates,
  // by when the deploy that built it may have removed the file it came from.
  await Promise.all(
    names.filter((name) => !name.startsWith('sable-model-')).map((name) => storage.delete(name))
  );
}

async function clearStateCache(name: string): Promise<void> {
  const database = await openExistingDatabase(name);
  if (!database) return;

  try {
    const stores = Array.from(database.objectStoreNames);
    if (stores.length === 0) return;
    const rooms = database.objectStoreNames.contains('custom')
      ? await listLegacySearchRooms(database)
      : undefined;
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction(stores, 'readwrite');
      for (const name of stores) {
        const store = tx.objectStore(name);
        if (name === 'custom') {
          if (rooms) store.put(rooms, SEARCH_ROOMS_KEY);
          store.delete(IDBKeyRange.upperBound(SEARCH_KEY_PREFIX, true));
          store.delete(IDBKeyRange.lowerBound(`${SEARCH_KEY_PREFIX}\uffff`, true));
        } else {
          store.clear();
        }
      }
      tx.oncomplete = () => {
        resolve();
      };
      tx.onerror = () => {
        reject(tx.error ?? new Error(`Could not reset ${name}`));
      };
      tx.onabort = () => {
        reject(tx.error ?? new Error(`Could not reset ${name}`));
      };
    });
  } finally {
    database.close();
  }
}

async function listLegacySearchRooms(database: IDBDatabase): Promise<number[] | undefined> {
  const stored = await new Promise<{ keys: IDBValidKey[]; rooms: number[] | undefined }>(
    (resolve, reject) => {
      const tx = database.transaction('custom', 'readonly');
      const store = tx.objectStore('custom');
      const keys = store.getAllKeys(
        IDBKeyRange.bound(LEGACY_SEARCH_KEY_PREFIX, `${LEGACY_SEARCH_KEY_PREFIX}\uffff`)
      );
      const rooms = store.get(SEARCH_ROOMS_KEY);
      tx.oncomplete = () => {
        resolve({ keys: keys.result, rooms: rooms.result as number[] | undefined });
      };
      tx.onerror = () => {
        reject(tx.error ?? new Error('Could not read the search rooms'));
      };
      tx.onabort = () => {
        reject(tx.error ?? new Error('Could not read the search rooms'));
      };
    }
  );
  if (stored.keys.length === 0) return undefined;
  const bytes = stored.rooms ? Uint8Array.from(stored.rooms) : undefined;
  const rooms = bytes
    ? (JSON.parse(
        new TextDecoder().decode(bytes[0] === 0x78 ? unzlibSync(bytes) : bytes)
      ) as string[])
    : [];
  const listed = new Set(rooms);
  for (const key of stored.keys) {
    if (typeof key === 'string') listed.add(key.slice(LEGACY_SEARCH_KEY_PREFIX.length));
  }
  if (listed.size === rooms.length) return undefined;
  return Array.from(new TextEncoder().encode(JSON.stringify([...listed])));
}

function rejections(results: PromiseSettledResult<unknown>[]): unknown[] {
  return results
    .filter((result) => result.status === 'rejected')
    .map((result): unknown => result.reason);
}

export async function deleteAccountWebStorage(accountId: string): Promise<void> {
  const prefix = `${APP_DATABASE_PREFIX}${ACCOUNT_STORE_INFIX}${accountId}`;
  const listed = await listedDatabaseNames();
  const names = listed
    ? listed.filter((name) => name === prefix || name.startsWith(`${prefix}::`))
    : derivedNames([prefix], ACCOUNT_DATABASE_SUFFIXES);

  const failures = rejections(await Promise.allSettled([...new Set(names)].map(deleteDatabase)));

  if (failures.length > 0) {
    throw new AggregateError(failures, `Could not delete the local store for ${accountId}`);
  }
}

export async function resetWebStorage(accountIds: readonly string[] = []): Promise<void> {
  const ids = storeIds(accountIds);
  const listed = await listedDatabaseNames();
  const crypto = listed
    ? listed.filter((name) => name.endsWith(CRYPTO_DATABASE_SUFFIX))
    : derivedNames(ids, [CRYPTO_DATABASE_SUFFIX]);
  const caches = listed
    ? listed.filter(
        (name) => !name.includes(CRYPTO_DATABASE_SUFFIX) && !name.endsWith(SEARCH_DATABASE_SUFFIX)
      )
    : derivedNames(ids, CACHE_DATABASE_SUFFIXES);

  const failures = [
    ...rejections(await Promise.allSettled([...new Set(crypto)].map(clearSlidingSyncPosition))),
    ...rejections(
      await Promise.allSettled(
        [...new Set(caches)].map((name) =>
          name.endsWith(STATE_DATABASE_SUFFIX) ? clearStateCache(name) : deleteDatabase(name)
        )
      )
    ),
    ...rejections(await Promise.allSettled([clearHttpCaches()])),
  ];

  if (failures.length > 0) {
    throw new AggregateError(failures, 'Could not fully reset the local caches');
  }
}
import { unzlibSync } from 'fflate';

export async function wipeWebStorage(accountIds: readonly string[] = []): Promise<void> {
  const names =
    typeof globalThis.indexedDB.databases === 'function'
      ? (await globalThis.indexedDB.databases()).flatMap(({ name }) =>
          name?.startsWith('sable-') ? [name] : []
        )
      : [
          DATABASE_NAME,
          'sable-notifications',
          'sable-sounds',
          ...derivedNames(storeIds(accountIds), ACCOUNT_DATABASE_SUFFIXES),
        ];
  const failures = rejections(
    await Promise.allSettled([...names.map(deleteDatabase), clearHttpCaches()])
  );
  if (failures.length > 0) throw new AggregateError(failures, 'Could not delete the local data');

  for (const storage of [localStorage, sessionStorage]) {
    for (const key of Object.keys(storage)) {
      if (key.startsWith('sable')) storage.removeItem(key);
    }
  }
}
