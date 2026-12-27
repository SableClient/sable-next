import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { ShownDesktopNotification } from '../../src/lib/platform/desktop-notification-types';
import { DesktopNotifications, validRequest } from './desktop-notifications';

let dir: string;
let emit: (json: string) => void;
const native = {
  showNotification:
    vi.fn<(request: { icon?: string; sound?: string }) => Promise<ShownDesktopNotification>>(),
  closeNotification: vi.fn().mockResolvedValue(undefined),
  notificationsInhibited: vi.fn().mockResolvedValue(true),
  watchNotificationEvents: vi.fn((notify: (json: string) => void) => {
    emit = notify;
  }),
};

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sable-notifications-'));
  native.showNotification.mockReset().mockResolvedValue({ id: 5, playsSound: true });
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function notifications(send = vi.fn()) {
  return {
    send,
    shown: new DesktopNotifications(dir, 'Sable', 'moe.sable.client', send, () => native),
  };
}

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false
  );

test('names the sound file only once the renderer supplied one', async () => {
  const { shown } = notifications();
  const request = { title: 'Alice', body: 'hi', icon: null, sound: true };

  await shown.show(request);
  await shown.setSound(new Uint8Array([1, 2, 3]));
  await shown.show(request);
  await shown.show({ ...request, sound: false });
  await shown.setSound(null);
  await shown.show(request);

  expect(native.showNotification.mock.calls.map(([call]) => call.sound)).toEqual([
    undefined,
    join(dir, 'notification-sound.wav'),
    undefined,
    undefined,
  ]);
  expect(native.showNotification.mock.calls[0]?.[0]).toMatchObject({
    appId: 'moe.sable.client',
    title: 'Alice',
    body: 'hi',
  });
});

test('keeps the sound where the server can read it until it is turned off', async () => {
  const { shown } = notifications();
  const file = join(dir, 'notification-sound.wav');

  await shown.setSound(new Uint8Array([1, 2, 3]).buffer);
  expect([...(await readFile(file))]).toEqual([1, 2, 3]);
  await shown.setSound(null);

  expect(await exists(file)).toBe(false);
});

test('writes the avatar for the server and removes it once the alert closes', async () => {
  const { shown, send } = notifications();

  await shown.show({ title: 't', body: 'b', icon: new Uint8Array([9]), sound: false });
  const icon = fileURLToPath(native.showNotification.mock.calls[0]?.[0].icon as string);
  expect(await exists(icon)).toBe(true);

  emit(JSON.stringify({ id: 5, event: 'closed' }));

  await vi.waitFor(async () => {
    expect(await exists(icon)).toBe(false);
  });
  expect(send).toHaveBeenCalledWith({ id: 5, event: 'closed' });
});

test('drops the avatar when the server refuses the alert', async () => {
  const { shown } = notifications();
  native.showNotification.mockRejectedValue(new Error('no bus'));

  await expect(
    shown.show({ title: 't', body: 'b', icon: new Uint8Array([9]), sound: false })
  ).rejects.toThrow('no bus');

  const icon = fileURLToPath(native.showNotification.mock.calls[0]?.[0].icon as string);
  await vi.waitFor(async () => {
    expect(await exists(icon)).toBe(false);
  });
});

test('forwards only the events of alerts it showed', async () => {
  const { shown, send } = notifications();
  await shown.show({ title: 't', body: 'b', icon: null, sound: false });

  emit(JSON.stringify({ id: 99, event: 'clicked' }));
  emit(JSON.stringify({ id: 5, event: 'clicked' }));

  expect(send.mock.calls).toEqual([[{ id: 5, event: 'clicked' }]]);
});

test('closes only alerts it showed', async () => {
  const { shown } = notifications();
  await shown.show({ title: 't', body: 'b', icon: null, sound: false });

  await shown.close(99);
  await shown.close(5);

  expect(native.closeNotification.mock.calls).toEqual([[5]]);
});

test('accepts only well formed requests', () => {
  const valid = { title: 't', body: 'b', icon: null, sound: true };

  expect(validRequest(valid)).toBe(true);
  expect(validRequest({ ...valid, icon: new Uint8Array(2) })).toBe(true);
  expect(validRequest({ ...valid, icon: new Uint8Array(3_000_000) })).toBe(false);
  expect(validRequest({ ...valid, icon: 'file:///etc/passwd' })).toBe(false);
  expect(validRequest({ ...valid, sound: 'yes' })).toBe(false);
  expect(validRequest({ ...valid, title: 1 })).toBe(false);
  expect(validRequest(null)).toBe(false);
});
