import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { beforeEach, expect, test } from 'vitest';

import {
  confirmPayload,
  countPayloadLaunch,
  isRejected,
  removeStalePayloads,
  selectPayload,
  stagePayload,
} from './payload-store';

let root: string;

function install(version: string, shell = 'shell-a'): void {
  mkdirSync(join(root, version), { recursive: true });
  writeFileSync(join(root, version, 'payload.json'), JSON.stringify({ version, shell }));
  stagePayload(root, version);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'sable-payloads-'));
});

test('a staged payload runs only in its own shell and when newer than the package', () => {
  install('2.1.0');
  expect(selectPayload(root, 'shell-a', '2.0.0')?.dir).toBe(join(root, '2.1.0'));
  expect(selectPayload(root, 'shell-b', '2.0.0')).toBeUndefined();
  expect(selectPayload(root, 'shell-a', '2.1.0')).toBeUndefined();
});

test('a payload that never starts is rolled back, counting only launches that held the lock', () => {
  install('2.1.0');
  for (let launch = 0; launch < 2; launch++) {
    expect(selectPayload(root, 'shell-a', '2.0.0')).toBeDefined();
    expect(selectPayload(root, 'shell-a', '2.0.0')).toBeDefined();
    countPayloadLaunch(root, '2.1.0');
  }
  expect(selectPayload(root, 'shell-a', '2.0.0')).toBeUndefined();
  expect(isRejected(root, '2.1.0')).toBe(true);
});

test('a payload that started keeps running', () => {
  install('2.1.0');
  for (let launch = 0; launch < 4; launch++) {
    expect(selectPayload(root, 'shell-a', '2.0.0')).toBeDefined();
    countPayloadLaunch(root, '2.1.0');
    confirmPayload(root, '2.1.0');
  }
});

test('cleanup keeps the running and the staged payload', () => {
  install('2.0.5');
  install('2.1.0');
  mkdirSync(join(root, '2.0.1'));
  writeFileSync(join(root, '2.2.0.download'), '');
  removeStalePayloads(root, '2.0.5');
  expect(readdirSync(root).sort()).toEqual(['2.0.5', '2.1.0', 'state.json']);
  removeStalePayloads(root, undefined);
  expect(existsSync(join(root, '2.0.5'))).toBe(false);
});
