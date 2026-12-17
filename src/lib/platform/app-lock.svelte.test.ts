import { expect, test, vi } from 'vitest';

import type { AppLockGrace } from '#lib/settings/definitions.js';
import { AppLock } from './app-lock.svelte.js';
import type { OwnerAuthentication } from './app-lock.js';

vi.mock('./app-lock.js', () => ({
  authenticateOwner: vi.fn(),
  biometricAvailability: vi.fn(),
  setAppLockCover: vi.fn(),
}));

function setup(options: { enabled?: boolean; grace?: AppLockGrace } = {}) {
  const state = {
    enabled: options.enabled ?? true,
    grace: options.grace ?? '1m',
    now: 1_000_000,
    result: 'granted' as OwnerAuthentication,
  };
  const disable = vi.fn(() => {
    state.enabled = false;
  });
  const lock = new AppLock({
    enabled: () => state.enabled,
    grace: () => state.grace,
    now: () => state.now,
    authenticate: () => Promise.resolve(state.result),
    disable,
  });
  return { lock, state, disable };
}

function background(lock: AppLock, state: { now: number }, ms: number): void {
  lock.hide();
  state.now += ms;
  lock.show();
}

test('starts locked only when the lock is on', () => {
  expect(setup().lock.locked).toBe(true);
  expect(setup({ enabled: false }).lock.locked).toBe(false);
});

test('stays unlocked for a short stay in the background', async () => {
  const { lock, state } = setup();
  await lock.unlock();
  background(lock, state, 59_999);
  expect(lock.locked).toBe(false);
});

test.each([
  ['1m', 60_000],
  ['5m', 300_000],
  ['15m', 900_000],
] as const)('locks once %s has passed', async (grace, ms) => {
  const { lock, state } = setup({ grace });
  await lock.unlock();
  background(lock, state, ms - 1);
  expect(lock.locked).toBe(false);
  background(lock, state, ms);
  expect(lock.locked).toBe(true);
});

test('locks as soon as the app is hidden when the grace is immediate', async () => {
  const { lock } = setup({ grace: 'immediate' });
  await lock.unlock();
  lock.hide();
  expect(lock.locked).toBe(true);
});

test('locks when the clock went backwards', async () => {
  const { lock, state } = setup();
  await lock.unlock();
  background(lock, state, -1);
  expect(lock.locked).toBe(true);
});

test('does nothing while the lock is off', () => {
  const { lock, state } = setup({ enabled: false, grace: 'immediate' });
  background(lock, state, 10_000_000);
  expect(lock.locked).toBe(false);
});

test('stays locked when authentication is denied', async () => {
  const { lock, state } = setup();
  state.result = 'denied';
  await lock.unlock();
  expect(lock.locked).toBe(true);
});

test('a device without a passcode unlocks and turns the lock off', async () => {
  const { lock, state, disable } = setup();
  state.result = 'unprotected';
  await lock.unlock();
  expect(lock.locked).toBe(false);
  expect(disable).toHaveBeenCalledOnce();
});

test('asks once at a time', () => {
  const authenticate = vi.fn(() => new Promise<OwnerAuthentication>(() => {}));
  const busy = new AppLock({
    enabled: () => true,
    grace: () => '1m',
    now: () => 0,
    authenticate,
    disable: () => {},
  });
  void busy.unlock();
  void busy.unlock();
  expect(authenticate).toHaveBeenCalledOnce();
});

test('turning the lock on is undone when the owner cannot pass it', async () => {
  const { lock, state, disable } = setup();
  state.result = 'denied';
  await lock.confirmEnabled();
  expect(disable).toHaveBeenCalledOnce();
  state.result = 'granted';
  disable.mockClear();
  await lock.confirmEnabled();
  expect(disable).not.toHaveBeenCalled();
});
