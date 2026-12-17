import { openDB } from 'idb';

const STORE = 'chimes';
const KEY = 'notification';

async function withStore<T>(use: (database: Awaited<ReturnType<typeof open>>) => Promise<T>) {
  const database = await open();
  try {
    return await use(database);
  } finally {
    database.close();
  }
}

function open() {
  return openDB('sable-sounds', 1, {
    upgrade(database) {
      database.createObjectStore(STORE);
    },
  });
}

export async function loadCustomChime(): Promise<ArrayBuffer | undefined> {
  const bytes: unknown = await withStore((database) => database.get(STORE, KEY));
  return bytes instanceof ArrayBuffer ? bytes : undefined;
}

export function saveCustomChime(bytes: ArrayBuffer): Promise<void> {
  return withStore(async (database) => {
    const transaction = database.transaction(STORE, 'readwrite');
    await Promise.all([transaction.store.put(bytes, KEY), transaction.done]);
  });
}

export function deleteCustomChime(): Promise<void> {
  return withStore(async (database) => {
    const transaction = database.transaction(STORE, 'readwrite');
    await Promise.all([transaction.store.delete(KEY), transaction.done]);
  });
}
