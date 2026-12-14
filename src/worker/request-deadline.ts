const REQUEST_TIMEOUT_MS = 120_000;
const MIN_UPLOAD_TIMEOUT_MS = 5 * 60_000;
const UPLOAD_BYTES_PER_SECOND = 125_000;
const UPLOAD_PATH = /^\/_matrix\/media\/[^/]+\/upload(\/|$)/;
const MEDIA_PATH = /^\/_matrix\/(media|client\/v1\/media)\//;

type Fetch = typeof fetch;

function isUpload(request: Request, url: URL): boolean {
  if (request.method !== 'POST' && request.method !== 'PUT') return false;
  return UPLOAD_PATH.test(url.pathname);
}

export function uploadTimeoutMs(bytes: number): number {
  return Math.max(Math.floor(bytes / UPLOAD_BYTES_PER_SECOND) * 1000, MIN_UPLOAD_TIMEOUT_MS);
}

async function timeoutMs(request: Request): Promise<number | null> {
  const url = new URL(request.url);
  if (isUpload(request, url)) return uploadTimeoutMs((await request.clone().blob()).size);
  if (MEDIA_PATH.test(url.pathname)) return null;
  return Number(url.searchParams.get('timeout')) + REQUEST_TIMEOUT_MS;
}

export function withRequestDeadline(base: Fetch): Fetch {
  return async (input, init) => {
    if (!(input instanceof Request) || init !== undefined) return base(input, init);
    const timeout = await timeoutMs(input);
    if (timeout === null) return base(input);
    const signal = AbortSignal.any([input.signal, AbortSignal.timeout(timeout)]);
    return base(new Request(input, { signal }));
  };
}

export function installRequestDeadline(scope: { fetch: Fetch }): void {
  scope.fetch = withRequestDeadline(scope.fetch.bind(scope));
}
