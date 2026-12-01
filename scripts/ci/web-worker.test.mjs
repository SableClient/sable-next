import assert from 'node:assert/strict';
import { test } from 'node:test';
import worker from '../../infra/web/worker.mjs';

const spa = new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } });
const env = { ASSETS: { fetch: async () => spa } };
const get = (path) => worker.fetch(new Request(`https://app.sable.moe${path}`), env);

test('a missing hashed asset is a 404, not the app shell', async () => {
  for (const path of [
    '/_app/immutable/assets/NOPE.wasm',
    '/_app/immutable/chunks/old.js',
    '/_app/immutable/assets/old.css',
  ]) {
    assert.equal((await get(path)).status, 404, path);
  }
});

test('an app route ending in a server name is not mistaken for a file', async () => {
  for (const path of ['/rooms/!abc:matrix.org', '/space/!x:example.com/!y:example.com']) {
    assert.equal(await get(path), spa, path);
  }
});

test('an app route outside Cloudflare navigation detection still gets the app shell', async () => {
  assert.equal(await get('/space/abc/def'), spa);
});

const WASM = '/_app/immutable/workers/assets/core.wasm';
const assets = {
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === `${WASM}.br`) {
      return new Response('compressed', {
        headers: { 'content-type': 'application/octet-stream' },
      });
    }
    if (pathname === WASM) {
      return new Response('raw', { headers: { 'content-type': 'application/wasm' } });
    }
    return spa;
  },
};
const getWasm = (path, init) =>
  worker.fetch(new Request(`https://app.sable.moe${path}`, init), { ASSETS: assets });

test('a wasm module is served from its brotli sidecar when the client accepts br', async () => {
  const response = await getWasm(WASM, { headers: { 'accept-encoding': 'gzip, br' } });
  assert.equal(await response.text(), 'compressed');
  assert.equal(response.headers.get('content-type'), 'application/wasm');
  assert.equal(response.headers.get('content-encoding'), 'br');
  assert.match(response.headers.get('vary'), /accept-encoding/i);
});

test('the original client Accept-Encoding wins over the one Cloudflare forwards', async () => {
  const request = new Request(`https://app.sable.moe${WASM}`, {
    headers: { 'accept-encoding': 'gzip' },
  });
  Object.defineProperty(request, 'cf', { value: { clientAcceptEncoding: 'br' } });
  const response = await worker.fetch(request, { ASSETS: assets });
  assert.equal(response.headers.get('content-encoding'), 'br');
});

test('a client without br gets the uncompressed module', async () => {
  for (const encoding of ['gzip', 'gzip, br;q=0', 'brotli']) {
    const response = await getWasm(WASM, { headers: { 'accept-encoding': encoding } });
    assert.equal(await response.text(), 'raw', encoding);
  }
});

test('a missing wasm module is a 404 even when the client accepts br', async () => {
  const response = await getWasm('/_app/immutable/assets/gone.wasm', {
    headers: { 'accept-encoding': 'br' },
  });
  assert.equal(response.status, 404);
});

test('a retained wasm module without a sidecar is served as is', async () => {
  const retained = {
    fetch: async (request) =>
      new URL(request.url).pathname.endsWith('.br')
        ? spa
        : new Response('raw', { headers: { 'content-type': 'application/wasm' } }),
  };
  const old = await worker.fetch(
    new Request(`https://app.sable.moe${WASM}`, { headers: { 'accept-encoding': 'br' } }),
    { ASSETS: retained }
  );
  assert.equal(await old.text(), 'raw');
});
