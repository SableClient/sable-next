import { expect, test } from 'vitest';

import type { SendStateView } from '#src/generated/protocol';

import { sendStatus } from './send-status';

const live = false;
const paused = true;

function failed(recoverable: boolean, blocked: boolean): SendStateView {
  return {
    status: 'failed',
    error: 'boom',
    recoverable,
    blocked: blocked ? { kind: 'verify_this_device' } : null,
  };
}

test('a recoverable failure is retrying while the core can retry it', () => {
  expect(sendStatus(failed(true, false), live)).toBe('retrying');
});

test('a recoverable failure is failed while the account is locked', () => {
  expect(sendStatus(failed(true, false), paused)).toBe('failed');
});

test('a blocked failure is failed even when recoverable', () => {
  expect(sendStatus(failed(true, true), live)).toBe('failed');
});

test('an unrecoverable failure is failed', () => {
  expect(sendStatus(failed(false, false), live)).toBe('failed');
});
