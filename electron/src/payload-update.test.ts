import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { create } from 'tar';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

vi.mock('electron', () => ({
  net: { fetch: (...args: Parameters<typeof fetch>) => fetch(...args) },
}));

import { stagedVersion, type PayloadManifest } from './payload-store';
import { downloadPayload } from './payload-update';

let root: string;
let archive: Buffer;

beforeEach(async () => {
  const source = mkdtempSync(join(tmpdir(), 'sable-payload-src-'));
  mkdirSync(join(source, 'app'));
  mkdirSync(join(source, 'dist'));
  writeFileSync(join(source, 'app', 'main.cjs'), 'module.exports = 1;');
  writeFileSync(join(source, 'dist', 'index.html'), '<html></html>');
  const file = join(source, 'payload.tar.gz');
  await create({ gzip: true, portable: true, cwd: source, file }, ['app', 'dist']);
  archive = readFileSync(file);
  root = mkdtempSync(join(tmpdir(), 'sable-payloads-'));
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response(new Uint8Array(archive))))
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function manifest(fields: Partial<PayloadManifest> = {}): PayloadManifest {
  return {
    version: '2.1.0',
    platform: 'linux',
    arch: 'x64',
    shell: 'shell-a',
    url: 'https://example.invalid/payload.tar.gz',
    sha512: createHash('sha512').update(archive).digest('base64'),
    size: archive.length,
    ...fields,
  };
}

test('a downloaded payload is extracted and staged', async () => {
  const progress: number[] = [];
  await downloadPayload(manifest(), root, (percent) => progress.push(percent));
  expect(readFileSync(join(root, '2.1.0', 'app', 'main.cjs'), 'utf8')).toBe('module.exports = 1;');
  expect(JSON.parse(readFileSync(join(root, '2.1.0', 'payload.json'), 'utf8'))).toEqual(manifest());
  expect(stagedVersion(root)).toBe('2.1.0');
  expect(progress.at(-1)).toBe(100);
});

test('a payload with the wrong checksum is discarded', async () => {
  await expect(downloadPayload(manifest({ sha512: 'AAAA' }), root, () => {})).rejects.toThrow(
    'checksum'
  );
  expect(readdirSync(root)).toEqual([]);
  expect(stagedVersion(root)).toBeUndefined();
});
