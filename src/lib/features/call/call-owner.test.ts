import { beforeEach, expect, test } from 'vitest';

import { acquireCallOwner, resetCallOwner } from './call-owner';

beforeEach(() => {
  resetCallOwner();
});

test('a second call cannot start while one is running', () => {
  const first = acquireCallOwner();

  expect(first).toBeDefined();
  expect(acquireCallOwner()).toBeUndefined();
});

test('releasing a lease lets the next call start', () => {
  acquireCallOwner()?.();

  expect(acquireCallOwner()).toBeDefined();
});

test('a stale lease cannot release the call that replaced it', () => {
  const stale = acquireCallOwner();
  stale?.();
  const current = acquireCallOwner();

  stale?.();

  expect(current).toBeDefined();
  expect(acquireCallOwner()).toBeUndefined();
});
