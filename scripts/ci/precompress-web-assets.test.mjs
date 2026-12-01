import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliDecompressSync } from 'node:zlib';
import { precompress } from './precompress-web-assets.mjs';

test('every wasm module gets a brotli sidecar and nothing else does', async () => {
  const root = mkdtempSync(join(tmpdir(), 'sable-precompress-'));
  mkdirSync(join(root, 'workers/assets'), { recursive: true });
  const wasm = join(root, 'workers/assets/core.wasm');
  const module = Buffer.from('\0asm'.repeat(1000));
  writeFileSync(wasm, module);
  writeFileSync(join(root, 'chunk.js'), 'export {}');

  await precompress(root);

  assert.deepEqual(brotliDecompressSync(readFileSync(`${wasm}.br`)), module);
  assert.equal(existsSync(join(root, 'chunk.js.br')), false);
});
