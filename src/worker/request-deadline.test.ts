import { afterEach, expect, test, vi } from 'vitest';

import { uploadTimeoutMs, withRequestDeadline } from './request-deadline';

const HOST = 'https://hs.example';

function capturing() {
  const seen: Request[] = [];
  const base = vi.fn((input: RequestInfo | URL) => {
    if (input instanceof Request) seen.push(input);
    return Promise.resolve(new Response('{}'));
  });
  return { base: base as unknown as typeof fetch, seen, calls: base.mock.calls };
}

function upload(bytes: number, signal?: AbortSignal, path = '/_matrix/media/v3/upload') {
  return new Request(`${HOST}${path}`, { method: 'POST', body: new Uint8Array(bytes), signal });
}

afterEach(() => {
  vi.restoreAllMocks();
});

test('sizes the deadline like the SDK does natively', () => {
  expect(uploadTimeoutMs(0)).toBe(300_000);
  expect(uploadTimeoutMs(125_000 * 600)).toBe(600_000);
});

test('aborts an upload that outlives its deadline', async () => {
  const deadline = new AbortController();
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
  const { base, seen } = capturing();

  await withRequestDeadline(base)(upload(125_000 * 400));

  expect(timeout).toHaveBeenCalledWith(400_000);
  expect(seen[0]?.signal.aborted).toBe(false);
  deadline.abort(new DOMException('timed out', 'TimeoutError'));
  expect(seen[0]?.signal.aborted).toBe(true);
});

test('keeps the caller able to abort the upload', async () => {
  vi.spyOn(AbortSignal, 'timeout').mockReturnValue(new AbortController().signal);
  const caller = new AbortController();
  const { base, seen } = capturing();

  await withRequestDeadline(base)(upload(10, caller.signal));
  caller.abort();

  expect(seen[0]?.signal.aborted).toBe(true);
});

test('sends the upload body unchanged', async () => {
  vi.spyOn(AbortSignal, 'timeout').mockReturnValue(new AbortController().signal);
  const { base, seen } = capturing();

  await withRequestDeadline(base)(
    upload(1234, undefined, '/_matrix/media/v3/upload/hs.example/abc')
  );

  const [sent] = seen;
  expect(sent).toBeDefined();
  expect((await sent.arrayBuffer()).byteLength).toBe(1234);
});

test('leaves a media download alone', async () => {
  const timeout = vi.spyOn(AbortSignal, 'timeout');
  const { base, calls } = capturing();
  const request = new Request(`${HOST}/_matrix/client/v1/media/download/hs.example/abc`);

  await withRequestDeadline(base)(request);

  expect(calls[0]?.[0]).toBe(request);
  expect(timeout).not.toHaveBeenCalled();
});

test.each([
  ['an ordinary request', '/_matrix/client/v3/rooms/!r:hs.example/receipt/m.read/$e', 120_000],
  [
    'a sync long-poll',
    '/_matrix/client/unstable/org.matrix.simplified_msc3575/sync?timeout=30000',
    150_000,
  ],
])('gives %s a deadline', async (_name, path, expected) => {
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(new AbortController().signal);
  const { base } = capturing();

  await withRequestDeadline(base)(new Request(`${HOST}${path}`, { method: 'POST' }));

  expect(timeout).toHaveBeenCalledWith(expected);
});
