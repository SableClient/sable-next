import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { GenericContainer, Wait } from 'testcontainers';

const IMAGE = 'ghcr.io/continuwuity/continuwuity:latest';
const CLIENT_SERVER_PORT = 8008;
// The server mints its OAuth 2.0 metadata URLs at boot and the browser follows
// them through a redirect login, so the host port has to be known beforehand.
const HOST_PORT = 18008;
const CLIENT_HOST = process.env.TESTCONTAINERS_HOST_OVERRIDE ?? '127.0.0.1';
export const PUBLIC_URL = `http://${CLIENT_HOST}:${String(HOST_PORT)}`;
const SERVER_NAME = 'test.local';
// A release build refuses challengeless registration, so registering needs a token.
const REGISTRATION_TOKEN = 'sable-e2e';
const API_REACHABLE_TIMEOUT = 60_000;
const API_ATTEMPT_TIMEOUT = 5_000;
const execFileAsync = promisify(execFile);

export type TestHomeserver = {
  baseUrl: string;
  containerId: string;
};

export type RegisteredSession = {
  accessToken: string;
  userId: string;
  deviceId: string;
};

export const TIMELINE_ROOM_NAME = 'Timeline fixture';
export const TIMELINE_MESSAGE_COUNT = 100;

export async function startContinuwuity(): Promise<TestHomeserver> {
  await removeStaleHomeservers();

  const container = await new GenericContainer(IMAGE)
    .withExposedPorts({ container: CLIENT_SERVER_PORT, host: HOST_PORT })
    .withEnvironment({
      CONTINUWUITY_SERVER_NAME: SERVER_NAME,
      CONTINUWUITY_WELL_KNOWN__CLIENT: PUBLIC_URL,
      CONTINUWUITY_ADDRESS: '0.0.0.0',
      CONTINUWUITY_PORT: String(CLIENT_SERVER_PORT),
      CONTINUWUITY_DATABASE_PATH: '/database',
      CONTINUWUITY_ALLOW_REGISTRATION: 'true',
      CONTINUWUITY_REGISTRATION_TOKEN: REGISTRATION_TOKEN,
      CONTINUWUITY_YES_I_AM_VERY_VERY_SURE_I_WANT_AN_OPEN_REGISTRATION_SERVER_PRONE_TO_ABUSE:
        'true',
      CONTINUWUITY_FORCE_DISABLE_FIRST_RUN_MODE: 'true',
      CONTINUWUITY_ALLOW_FEDERATION: 'false',
      CONTINUWUITY_ALLOW_CHECK_FOR_UPDATES: 'false',
    })
    .withTmpFs({ '/database': 'rw' })
    .withWaitStrategy(Wait.forLogMessage(/Listening on/))
    .withStartupTimeout(180_000)
    // Setup and teardown run in separate Playwright workers.
    .withAutoCleanup(false)
    .start();

  await waitForClientApi(container.getId());

  return {
    baseUrl: PUBLIC_URL,
    containerId: container.getId(),
  };
}

async function waitForClientApi(containerId: string): Promise<void> {
  const deadline = Date.now() + API_REACHABLE_TIMEOUT;
  let failure = 'no attempt made';
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${PUBLIC_URL}/_matrix/client/versions`, {
        signal: AbortSignal.timeout(API_ATTEMPT_TIMEOUT),
      });
      if (response.ok) return;
      failure = `HTTP ${String(response.status)}`;
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  const { stdout, stderr } = await execFileAsync('docker', [
    'logs',
    '--tail',
    '20',
    containerId,
  ]).catch((error: unknown) => ({ stdout: '', stderr: String(error) }));
  throw new Error(
    [
      `the homeserver is up but ${PUBLIC_URL} is not reachable from the runner: ${failure}`,
      `DOCKER_HOST=${process.env.DOCKER_HOST ?? '<unset>'}`,
      `TESTCONTAINERS_HOST_OVERRIDE=${process.env.TESTCONTAINERS_HOST_OVERRIDE ?? '<unset>'}`,
      stdout || stderr,
    ].join('\n')
  );
}

// An interrupted run leaves a container holding the port, with its accounts.
async function removeStaleHomeservers(): Promise<void> {
  const { stdout } = await execFileAsync('docker', [
    'ps',
    '-aq',
    '--filter',
    `publish=${String(HOST_PORT)}`,
  ]);
  for (const containerId of stdout.split('\n').filter(Boolean)) {
    await removeContinuwuity(containerId);
  }
}

export async function removeContinuwuity(containerId: string): Promise<void> {
  await execFileAsync('docker', ['rm', '-f', containerId]);
}

export async function registerUser(
  baseUrl: string,
  username: string,
  password: string
): Promise<RegisteredSession> {
  const url = `${baseUrl}/_matrix/client/v3/register?kind=user`;
  const probe = await fetch(url, {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
  const response =
    probe.status === 401
      ? await fetch(url, {
          method: 'POST',
          body: JSON.stringify({
            username,
            password,
            auth: {
              type: 'm.login.registration_token',
              token: REGISTRATION_TOKEN,
              session: ((await probe.json()) as { session: string }).session,
            },
          }),
        })
      : probe;
  if (!response.ok) {
    const body = await response.text();
    if (body.includes('M_USER_IN_USE')) return logIn(baseUrl, username, password);
    throw new Error(`register failed: ${String(response.status)} ${body}`);
  }
  const registration = (await response.json()) as {
    access_token?: string;
    user_id?: string;
    device_id?: string;
  };
  if (!registration.access_token || !registration.user_id) {
    throw new Error('register response did not include a session');
  }
  return {
    accessToken: registration.access_token,
    userId: registration.user_id,
    deviceId: registration.device_id ?? '',
  };
}

export async function logIn(
  baseUrl: string,
  username: string,
  password: string
): Promise<RegisteredSession> {
  const response = await fetch(`${baseUrl}/_matrix/client/v3/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      type: 'm.login.password',
      identifier: { type: 'm.id.user', user: username },
      password,
    }),
  });
  if (!response.ok) {
    throw new Error(`login failed: ${String(response.status)} ${await response.text()}`);
  }
  const session = (await response.json()) as {
    access_token?: string;
    user_id?: string;
    device_id?: string;
  };
  if (!session.access_token || !session.user_id) {
    throw new Error('login response did not include a session');
  }
  return {
    accessToken: session.access_token,
    userId: session.user_id,
    deviceId: session.device_id ?? '',
  };
}

export type SeededTimeline = {
  roomId: string;
  /** Event id per message index, so a permalink can name a real event. */
  eventIds: string[];
};

// A room of its own for any test that writes, so parallel workers cannot appear
// in each other's timelines.
export async function createRoom(
  baseUrl: string,
  accessToken: string,
  name: string
): Promise<string> {
  const create = await fetch(`${baseUrl}/_matrix/client/v3/createRoom`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${accessToken}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ name, preset: 'private_chat', visibility: 'private' }),
  });
  if (!create.ok) {
    throw new Error(`create room failed: ${String(create.status)} ${await create.text()}`);
  }
  const { room_id: roomId } = (await create.json()) as { room_id?: string };
  if (!roomId) throw new Error('create room response did not include a room id');
  return roomId;
}

export async function seedTimelineRoom(
  baseUrl: string,
  accessToken: string
): Promise<SeededTimeline> {
  const headers = {
    authorization: `Bearer ${accessToken}`,
    'content-type': 'application/json',
  };
  const create = await fetch(`${baseUrl}/_matrix/client/v3/createRoom`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      name: TIMELINE_ROOM_NAME,
      preset: 'private_chat',
      visibility: 'private',
    }),
  });
  if (!create.ok) {
    throw new Error(`create room failed: ${String(create.status)} ${await create.text()}`);
  }
  const { room_id: roomId } = (await create.json()) as { room_id?: string };
  if (!roomId) throw new Error('create room response did not include a room id');

  const eventIds: string[] = [];
  for (let index = 0; index < TIMELINE_MESSAGE_COUNT; index += 1) {
    const send = await fetch(
      `${baseUrl}/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/send/m.room.message/timeline-${String(index)}`,
      {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          msgtype: 'm.text',
          body: `Timeline message ${String(index)}${index % 7 === 0 ? ` ${'wrap '.repeat(80)}` : ''}`,
        }),
      }
    );
    if (!send.ok) {
      throw new Error(`send message failed: ${String(send.status)} ${await send.text()}`);
    }
    const { event_id: eventId } = (await send.json()) as { event_id?: string };
    if (!eventId) throw new Error('send message response did not include an event id');
    eventIds.push(eventId);
  }

  return { roomId, eventIds };
}

export async function sendTimelineMessage(
  baseUrl: string,
  accessToken: string,
  roomId: string,
  transactionId: string,
  body: string
): Promise<void> {
  const response = await fetch(
    `${baseUrl}/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/send/m.room.message/${encodeURIComponent(transactionId)}`,
    {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ msgtype: 'm.text', body }),
    }
  );
  if (!response.ok) {
    throw new Error(`send message failed: ${String(response.status)} ${await response.text()}`);
  }
}
