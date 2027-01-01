import type { MessagePortMain } from 'electron';

import {
  createCoreWorkerBoundary,
  type WorkerCore,
  type WorkerPort,
} from '../../src/worker/core-worker-boundary.ts';
import type { WorkerRequest } from '../../src/worker/protocol.ts';
import { coreProxy } from './proxy';

interface NativeCore {
  restore(): Promise<void>;
  setActive(active: boolean): Promise<void>;
  call(method: string, params: string): Promise<string>;
  fetchMedia(source: string, width: number, height: number, background: boolean): Promise<Buffer>;
  forgetMedia(source: string): Promise<void>;
  registerMedia(
    source: string,
    width: number,
    height: number,
    mime: string | null
  ): Promise<string>;
  servedMedia(handle: string): Promise<{ bytes: Buffer; headers: Record<string, string> } | null>;
  sendAttachment(request: string, bytes: Uint8Array): Promise<void>;
  sendGallery(request: string, bytes: Uint8Array): Promise<void>;
  uploadMedia(mime: string, bytes: Uint8Array): Promise<string>;
  rtcData(sessionId: string, frame: Uint8Array): Promise<Buffer>;
  subscribeEvents(onEvents: (json: string) => void): void;
}

interface NativeModule {
  SableCore: new (dataDir: string, logFilter: string | null) => NativeCore;
  setLogHandler(notify: (line: string) => void): void;
  setLogCapture(enabled: boolean): void;
  setLogFilter(filter: string | null): void;
  installKeyring(service: string, dataDir: string, logFilter: string | null): void;
  setProxy(url: string): void;
  installSavedProxy(dataDir: string, onChange: (proxy: string | null) => void): string | null;
}

const EVENT_BACKLOG_LIMIT = 4096;

const dataDir = process.env.SABLE_DATA_DIR;
if (!dataDir) throw new Error('SABLE_DATA_DIR is not set');
const identifier = process.env.SABLE_IDENTIFIER;
if (!identifier) throw new Error('SABLE_IDENTIFIER is not set');

// eslint-disable-next-line @typescript-eslint/no-require-imports
const native = require('./sable_node.node') as NativeModule;
function keyringFailure(service: string, directory: string): string | null {
  try {
    native.installKeyring(service, directory, process.env.SABLE_LOG ?? null);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

const pinnedLogFilter = process.env.SABLE_LOG !== undefined;

function serve(directory: string): void {
  const instance = new native.SableCore(directory, process.env.SABLE_LOG ?? null);
  void instance.restore();

  function unwrap<T>(promise: Promise<T>): Promise<T> {
    return promise.catch((error: unknown) => {
      throw new Error(error instanceof Error ? error.message : String(error));
    });
  }

  const core: WorkerCore = {
    call: (method, params) => unwrap(instance.call(method, params)),
    fetchMedia: (source, width, height, background) =>
      unwrap(instance.fetchMedia(source, width, height, background)),
    forgetMedia: (source) => unwrap(instance.forgetMedia(source)),
    registerMedia: (source, width, height, mime) =>
      unwrap(instance.registerMedia(source, width, height, mime)),
    sendAttachment: (request, bytes) => unwrap(instance.sendAttachment(request, bytes)),
    sendGallery: (request, items) => unwrap(instance.sendGallery(request, items)),
    uploadMedia: (mime, bytes) => unwrap(instance.uploadMedia(mime, bytes)),
    rtcData: (sessionId, frame) => unwrap(instance.rtcData(sessionId, frame)),
    setActive: (active) => unwrap(instance.setActive(active)),
  };

  const boundary = createCoreWorkerBoundary(
    Promise.resolve(core),
    (enabled) => {
      native.setLogCapture(enabled);
    },
    () => {
      process.exit(0);
    },
    (filter) => {
      if (!pinnedLogFilter) native.setLogFilter(filter);
    }
  );
  native.setLogHandler(boundary.handleLog);

  let backlog: string[] | null = [];
  let backlogged = 0;
  instance.subscribeEvents((json) => {
    if (!backlog) {
      boundary.handleEvent(json);
    } else if (backlogged < EVENT_BACKLOG_LIMIT) {
      backlog.push(json);
      backlogged += (JSON.parse(json) as unknown[]).length;
    }
  });

  function wrap(port: MessagePortMain): WorkerPort {
    let onmessage: WorkerPort['onmessage'] = null;
    const deliver = (data: WorkerRequest) => {
      void onmessage?.({ data } as MessageEvent<WorkerRequest>);
    };
    port.on('message', (event) => {
      deliver(event.data as WorkerRequest);
    });
    port.on('close', () => {
      deliver({ disconnect: true });
    });

    return {
      postMessage: (message) => {
        port.postMessage(message);
      },
      get onmessage() {
        return onmessage;
      },
      set onmessage(handler) {
        onmessage = handler;
      },
      onmessageerror: null,
      start: () => {
        port.start();
      },
    };
  }

  function serveMedia(port: MessagePortMain): void {
    port.on('message', (event) => {
      const { id, handle } = event.data as { id: number; handle: string };
      void instance.servedMedia(handle).then(
        (served) => {
          port.postMessage(served ? { id, status: 200, ...served } : { id, status: 404 });
        },
        () => {
          port.postMessage({ id, status: 502 });
        }
      );
    });
    port.start();
  }

  process.parentPort.on('message', (event) => {
    if (event.ports.length !== 1) return;
    const [port] = event.ports;
    if (event.data === 'media') {
      serveMedia(port);
      return;
    }
    // A page that left debug logging sends no filter, and this process outlives its reload.
    if (!pinnedLogFilter) native.setLogFilter(null);
    boundary.connect(wrap(port));

    const queued = backlog;
    backlog = null;
    for (const json of queued ?? []) boundary.handleEvent(json);
  });
}

function reportWindowProxy(windowProxy: string | null): void {
  process.parentPort.postMessage({ windowProxy });
}

const failure = keyringFailure(identifier, dataDir);
if (failure === null) {
  const proxy = process.env.SABLE_PROXY;
  if (proxy) native.setProxy(coreProxy(proxy));
  reportWindowProxy(
    process.env.SABLE_SAVED_PROXY === '1'
      ? native.installSavedProxy(dataDir, reportWindowProxy)
      : null
  );
  serve(dataDir);
} else {
  process.parentPort.postMessage({ keyringUnavailable: failure });
  // The main process quits once it shows the error; this only covers a lost message.
  setTimeout(() => {
    process.exit(1);
  }, 10_000);
}
