const BUILD_OUTPUT = '/_app/';

function acceptsBrotli(request) {
  const accepted = request.cf?.clientAcceptEncoding ?? request.headers.get('accept-encoding') ?? '';
  return accepted.split(',').some((coding) => {
    const [name, ...params] = coding.split(';').map((part) => part.trim());
    return name === 'br' && !params.some((param) => /^q=0(\.0*)?$/.test(param));
  });
}

// The wasm modules ship a brotli-11 sidecar, smaller than the edge's on-the-fly zstd.
async function precompressedWasm(request, env) {
  const sidecar = await env.ASSETS.fetch(new Request(`${request.url}.br`, request));
  // A missing sidecar comes back as the app shell.
  if (sidecar.headers.get('content-type')?.startsWith('text/html')) return null;
  if (sidecar.status !== 200 && sidecar.status !== 304) return null;

  const headers = new Headers(sidecar.headers);
  headers.set('content-type', 'application/wasm');
  headers.set('content-encoding', 'br');
  headers.append('vary', 'accept-encoding');
  return new Response(sidecar.body, { status: sidecar.status, headers, encodeBody: 'manual' });
}

// Runs first for wasm and otherwise only for a non-navigation request that matched no
// asset. Without it the SPA fallback answers a removed chunk or wasm module with
// index.html and a 200.
export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname.endsWith('.wasm')) {
      if (request.method === 'GET' && acceptsBrotli(request)) {
        const response = await precompressedWasm(request, env);
        if (response) return response;
      }
      const response = await env.ASSETS.fetch(request);
      if (!response.headers.get('content-type')?.startsWith('text/html')) return response;
    }
    if (pathname.startsWith(BUILD_OUTPUT)) {
      return new Response('Not found', { status: 404 });
    }
    return env.ASSETS.fetch(request);
  },
};
