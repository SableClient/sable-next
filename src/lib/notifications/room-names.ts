import { openDB, type IDBPDatabase } from 'idb';

import type { NotificationModeView } from '#src/generated/protocol';
import { bindServerNotificationOwner } from '#lib/platform/server-notification-owner.js';

import { appendPushEntry, type PushHistoryEntry, readPushHistory } from './push-history';

/** A service worker has no session to ask for a room's name, so the app leaves
    the names where it can read them. */
const DATABASE = 'sable-notifications';
const STORE = 'room-names';

const TELEMETRY_KEY = '\u0000telemetry-consent';

export async function putTelemetryConsent(enabled: boolean): Promise<void> {
  await withDatabase((database) => database.put(STORE, enabled, TELEMETRY_KEY));
}

export async function telemetryConsent(): Promise<boolean> {
  try {
    return (await withDatabase((database) => database.get(STORE, TELEMETRY_KEY))) === true;
  } catch (error) {
    console.debug('[sable notifications] telemetry consent unreadable', error);
    return false;
  }
}

let boundServerUser: string | null = null;

export class ServerSessionError extends Error {
  constructor(readonly status: number) {
    super(`server session unavailable (${status})`);
    this.name = 'ServerSessionError';
  }
}

export class ServerIdentityChangedError extends Error {
  constructor() {
    super('server identity changed');
    this.name = 'ServerIdentityChangedError';
  }
}

export function isServerAuthenticationFailure(error: unknown): boolean {
  return (
    error instanceof ServerIdentityChangedError ||
    (error instanceof ServerSessionError && (error.status === 401 || error.status === 403))
  );
}

export function boundServerIdentity(): string | null {
  return boundServerUser;
}

export async function bindServerNotificationIdentity(): Promise<void> {
  if (!import.meta.env.VITE_SABLE_SERVER_URL) return;
  const current = await currentServerUser();
  if (boundServerUser !== null && boundServerUser !== current) {
    throw new ServerIdentityChangedError();
  }
  if ('document' in globalThis) {
    await clearPushSessionsInDatabase(DATABASE);
    await bindServerNotificationOwner(current, clearServerPushSessions);
  }
  boundServerUser = current;
}

export async function currentServerUser(): Promise<string> {
  const base = new URL(import.meta.env.VITE_SABLE_SERVER_URL ?? '/', globalThis.location.href);
  const response = await fetch(new URL('/_sable/identity', base), {
    credentials: 'include',
    cache: 'no-store',
  });
  if (!response.ok) throw new ServerSessionError(response.status);
  const identity: unknown = await response.json();
  if (
    typeof identity !== 'object' ||
    identity === null ||
    !('id' in identity) ||
    typeof identity.id !== 'string' ||
    !/^(legacy|[0-9a-f-]{36})$/.test(identity.id)
  ) {
    throw new Error('invalid server identity');
  }
  return identity.id;
}

async function open(): Promise<IDBPDatabase> {
  let databaseName = DATABASE;
  if (import.meta.env.VITE_SABLE_SERVER_URL) {
    const id = await currentServerUser();
    if ('document' in globalThis && (boundServerUser === null || boundServerUser !== id)) {
      throw new Error('server identity changed');
    }
    databaseName += `-${id}`;
  }
  return openDatabase(databaseName);
}

function openDatabase(databaseName: string): Promise<IDBPDatabase> {
  return openDB(databaseName, 1, {
    upgrade(database) {
      database.createObjectStore(STORE);
    },
  });
}

async function withDatabase<T>(
  use: (database: IDBPDatabase) => Promise<T>,
  opening: Promise<IDBPDatabase> = open()
): Promise<T> {
  const database = await opening;
  try {
    return await use(database);
  } finally {
    database.close();
  }
}

export async function putRoomNames(names: ReadonlyMap<string, string>): Promise<void> {
  await putAll(names);
}

async function putAll(entries: Iterable<readonly [string, string]>): Promise<void> {
  await withDatabase(async (database) => {
    const { store, done } = database.transaction(STORE, 'readwrite');
    await Promise.all([...Array.from(entries, ([key, value]) => store.put(value, key)), done]);
  });
}

export async function roomName(roomId: string): Promise<string | null> {
  try {
    const stored: unknown = await withDatabase((database) => database.get(STORE, roomId));
    return typeof stored === 'string' ? stored : null;
  } catch (error) {
    console.debug('[sable notifications] room name unreadable', error);
    return null;
  }
}

const MODE_PREFIX = '\u0000mode:';

export async function putRoomModes(modes: ReadonlyMap<string, string>): Promise<void> {
  await putAll([...modes].map(([roomId, mode]) => [MODE_PREFIX + roomId, mode] as const));
}

export async function roomMode(roomId: string): Promise<NotificationModeView | null> {
  try {
    const stored: unknown = await withDatabase((database) =>
      database.get(STORE, MODE_PREFIX + roomId)
    );
    return stored === 'all' || stored === 'mentions' || stored === 'mute' ? stored : null;
  } catch (error) {
    console.debug('[sable notifications] room mode unreadable', error);
    return null;
  }
}

export interface PushContentPolicy {
  enabled: boolean;
  names: boolean;
  content: boolean;
  encryptedContent: boolean;
  notifyOnce: boolean;
  clearOnRead: boolean;
  quietWhenActiveElsewhere: boolean;
  inAppBanners: boolean;
}

const POLICY_KEY = '\u0000push-content-policy';

export async function putPushContentPolicy(policy: PushContentPolicy): Promise<void> {
  try {
    await withDatabase((database) => database.put(STORE, policy, POLICY_KEY));
  } catch (error) {
    console.debug('[sable notifications] push content policy not stored', error);
  }
}

export async function pushContentPolicy(): Promise<PushContentPolicy> {
  try {
    const stored = (await withDatabase((database) => database.get(STORE, POLICY_KEY))) as
      | Partial<PushContentPolicy>
      | undefined;
    return {
      enabled: stored?.enabled !== false,
      names: stored?.names !== false,
      content: stored?.content === true,
      encryptedContent: stored?.encryptedContent === true,
      notifyOnce: stored?.notifyOnce === true,
      clearOnRead: stored?.clearOnRead !== false,
      quietWhenActiveElsewhere: stored?.quietWhenActiveElsewhere === true,
      inAppBanners: stored?.inAppBanners === true,
    };
  } catch (error) {
    console.debug('[sable notifications] push content policy unreadable', error);
    return {
      enabled: true,
      names: false,
      content: false,
      encryptedContent: false,
      notifyOnce: false,
      clearOnRead: true,
      quietWhenActiveElsewhere: false,
      inAppBanners: false,
    };
  }
}

export interface PushSession {
  userId: string;
  deviceId?: string;
  homeserver: string;
  accessToken: string;
}

const SESSION_PREFIX = '\u0000session:';

function prefixed(prefix: string): IDBKeyRange {
  return IDBKeyRange.bound(prefix, `${prefix}\uffff`);
}

/** Remove browser-held Matrix tokens when a server user leaves this profile. */
export async function clearServerPushSessions(serverUserId: string): Promise<void> {
  if (!/^(legacy|[0-9a-f-]{36})$/.test(serverUserId)) throw new Error('invalid server identity');
  await Promise.all([
    clearPushSessionsInDatabase(DATABASE),
    clearPushSessionsInDatabase(`${DATABASE}-${serverUserId}`),
  ]);
}

async function clearPushSessionsInDatabase(name: string): Promise<void> {
  await withDatabase(
    (database) => database.delete(STORE, prefixed(SESSION_PREFIX)),
    openDatabase(name)
  );
}

export async function putPushSession(session: PushSession): Promise<void> {
  try {
    await withDatabase((database) => database.put(STORE, session, SESSION_PREFIX + session.userId));
  } catch (error) {
    console.debug('[sable notifications] push session not stored', error);
  }
}

export async function forgetPushSession(userId: string): Promise<void> {
  try {
    await withDatabase((database) => database.delete(STORE, SESSION_PREFIX + userId));
  } catch (error) {
    console.debug('[sable notifications] push session not forgotten', error);
  }
}

export async function forgetPushSessions(): Promise<void> {
  try {
    await withDatabase((database) => database.delete(STORE, prefixed(SESSION_PREFIX)));
  } catch (error) {
    console.debug('[sable notifications] push sessions not forgotten', error);
  }
}

export async function pushSession(userId: string | undefined): Promise<PushSession | null> {
  try {
    const stored = await withDatabase((database) =>
      userId === undefined
        ? database.getAll(STORE, prefixed(SESSION_PREFIX), 2)
        : database.getAll(STORE, SESSION_PREFIX + userId)
    );
    return stored.length === 1 ? readPushSession(stored[0]) : null;
  } catch (error) {
    console.debug('[sable notifications] push session unreadable', error);
    return null;
  }
}

/** MSC4174 expires an ack token after five minutes. */
export const PUSH_ACTIVATION_TTL_MS = 5 * 60 * 1000;

const ACTIVATION_PREFIX = '\u0000webpush-activation:';

export async function expectPushActivation(userId: string): Promise<void> {
  try {
    await withDatabase((database) =>
      database.put(STORE, { userId, at: Date.now() }, ACTIVATION_PREFIX + userId)
    );
  } catch (error) {
    console.debug('[sable notifications] push activation not noted', error);
  }
}

export async function settlePushActivation(userId: string): Promise<void> {
  try {
    await withDatabase((database) => database.delete(STORE, ACTIVATION_PREFIX + userId));
  } catch (error) {
    console.debug('[sable notifications] push activation not settled', error);
  }
}

export async function pendingPushActivations(now: number): Promise<string[]> {
  try {
    const stored = await withDatabase((database) =>
      database.getAll(STORE, prefixed(ACTIVATION_PREFIX))
    );
    return stored.flatMap((value) => {
      const pending = value as { userId?: unknown; at?: unknown } | undefined;
      return typeof pending?.userId === 'string' &&
        typeof pending.at === 'number' &&
        now - pending.at < PUSH_ACTIVATION_TTL_MS
        ? [pending.userId]
        : [];
    });
  } catch (error) {
    console.debug('[sable notifications] push activations unreadable', error);
    return [];
  }
}

function readPushSession(value: unknown): PushSession | null {
  const session = value as Partial<PushSession> | undefined;
  return typeof session?.userId === 'string' &&
    typeof session.homeserver === 'string' &&
    typeof session.accessToken === 'string'
    ? {
        userId: session.userId,
        ...(typeof session.deviceId === 'string' ? { deviceId: session.deviceId } : {}),
        homeserver: session.homeserver,
        accessToken: session.accessToken,
      }
    : null;
}

export type RoomNameSink = (names: ReadonlyMap<string, string>) => Promise<void>;

const WRITE_DELAY_MS = 1000;

export class RoomNameWriter {
  readonly #written = new Map<string, string>();
  readonly #pending = new Map<string, string>();
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly write: RoomNameSink = putRoomNames,
    private readonly delayMs: number = WRITE_DELAY_MS
  ) {}

  remember(names: ReadonlyMap<string, string>): void {
    for (const [roomId, name] of names) {
      if (this.#written.get(roomId) !== name) this.#pending.set(roomId, name);
    }
    if (this.#pending.size === 0 || this.#timer !== undefined) return;

    this.#timer = setTimeout(() => void this.flush(), this.delayMs);
  }

  async flush(): Promise<void> {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    if (this.#pending.size === 0) return;

    const batch = new Map(this.#pending);
    this.#pending.clear();
    try {
      await this.write(batch);
      for (const [roomId, name] of batch) this.#written.set(roomId, name);
    } catch (error) {
      console.debug('[sable notifications] room names not stored', error);
      for (const [roomId, name] of batch) {
        if (!this.#pending.has(roomId)) this.#pending.set(roomId, name);
      }
    }
  }

  dispose(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
  }
}

const HISTORY_KEY = '\u0000push-history';

export async function recordPush(entry: PushHistoryEntry): Promise<void> {
  try {
    await withDatabase(async (database) => {
      const { store, done } = database.transaction(STORE, 'readwrite');
      const history = readPushHistory(await store.get(HISTORY_KEY));
      await Promise.all([store.put(appendPushEntry(history, entry), HISTORY_KEY), done]);
    });
  } catch (error) {
    console.debug('[sable notifications] push history not recorded', error);
  }
}

export async function pushHistory(): Promise<PushHistoryEntry[]> {
  try {
    return readPushHistory(await withDatabase((database) => database.get(STORE, HISTORY_KEY)));
  } catch (error) {
    console.debug('[sable notifications] push history unreadable', error);
    return [];
  }
}

export async function clearPushHistory(): Promise<void> {
  await withDatabase((database) => database.delete(STORE, HISTORY_KEY));
}
