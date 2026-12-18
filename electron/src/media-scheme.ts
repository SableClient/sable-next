import { MessageChannelMain, type MessagePortMain, type UtilityProcess } from 'electron';

export const MEDIA_SCHEME = 'sable-media';

type Reply = {
  id: number;
  status: number;
  bytes?: Uint8Array<ArrayBuffer>;
  headers?: Record<string, string>;
};

let port: MessagePortMain | null = null;
let nextId = 0;
const waiting = new Map<number, (reply: Reply) => void>();

function settleAll(status: number): void {
  for (const [id, settle] of waiting) settle({ id, status });
  waiting.clear();
}

export function attachMediaServer(child: UtilityProcess): void {
  const { port1, port2 } = new MessageChannelMain();
  settleAll(503);
  port?.close();
  port = port1;
  port1.on('message', (event) => {
    const reply = event.data as Reply;
    waiting.get(reply.id)?.(reply);
    waiting.delete(reply.id);
  });
  port1.start();
  child.postMessage('media', [port2]);
  child.once('exit', () => {
    if (port !== port1) return;
    port = null;
    settleAll(503);
  });
}

export async function serveMedia(request: Request): Promise<Response> {
  const handle = new URL(request.url).pathname.slice(1);
  const current = port;
  const reply =
    current === null
      ? { id: -1, status: 503 }
      : await new Promise<Reply>((resolve) => {
          const id = nextId++;
          waiting.set(id, resolve);
          current.postMessage({ id, handle });
        });
  return new Response(reply.status === 200 ? reply.bytes : null, {
    status: reply.status,
    headers: reply.headers ?? { 'access-control-allow-origin': '*' },
  });
}
