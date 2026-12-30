import { transportFailure } from '../transport';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { createCoreWorkerBoundary, type WorkerCore, type WorkerPort } from './core-worker-boundary';
import type { WorkerMessage, WorkerRequest } from './protocol';

class FakePort implements WorkerPort {
  messages: WorkerMessage[] = [];
  onmessage: ((message: MessageEvent<WorkerRequest>) => unknown) | null = null;
  onmessageerror: ((event: MessageEvent) => unknown) | null = null;

  postMessage(message: WorkerMessage): void {
    this.messages.push(message);
  }

  start(): void {}

  send(request: WorkerRequest): Promise<void> {
    if (this.onmessage) this.onmessage({ data: request } as MessageEvent<WorkerRequest>);
    return new Promise((resolve) => setTimeout(resolve));
  }
}

afterEach(() => {
  vi.useRealTimers();
});

function fakeCore(call: WorkerCore['call'] = () => Promise.resolve('null')): WorkerCore {
  return {
    call,
    fetchMedia: () => Promise.resolve(new Uint8Array(new ArrayBuffer())),
    forgetMedia: () => Promise.resolve(),
    sendAttachment: () => Promise.resolve(),
    sendGallery: () => Promise.resolve(),
    uploadMedia: () => Promise.resolve(''),
    rtcData: () => Promise.resolve(new Uint8Array(new ArrayBuffer())),
    setActive: () => Promise.resolve(),
  };
}

test('a core rejecting with a bare payload keeps the protocol error', async () => {
  const boundary = createCoreWorkerBoundary(
    // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- the wasm core rejects with the bare payload
    Promise.resolve(fakeCore(() => Promise.reject('{"code":"unknown_room"}')))
  );
  const port = new FakePort();
  boundary.connect(port);

  await port.send({ id: 1, call: { method: 'session.restore', params: {} } });

  expect(port.messages).toEqual([{ id: 1, err: { code: 'unknown_room' } }]);
});

test('a core rejecting with an Error carrying the payload keeps the protocol error', async () => {
  const boundary = createCoreWorkerBoundary(
    Promise.resolve(fakeCore(() => Promise.reject(new Error('{"code":"unknown_room"}'))))
  );
  const port = new FakePort();
  boundary.connect(port);

  await port.send({ id: 1, call: { method: 'session.restore', params: {} } });

  expect(port.messages).toEqual([{ id: 1, err: { code: 'unknown_room' } }]);
});

test('a core rejecting with a plain message fails the command', async () => {
  const boundary = createCoreWorkerBoundary(
    Promise.resolve(fakeCore(() => Promise.reject(new Error('the media is gone'))))
  );
  const port = new FakePort();
  boundary.connect(port);

  await port.send({ id: 1, call: { method: 'session.restore', params: {} } });

  expect(port.messages).toEqual([{ id: 1, err: transportFailure('the media is gone') }]);
});

test('answers a health probe while a core command is pending', async () => {
  const core = fakeCore();
  core.call = () => new Promise<string>(() => {});
  const boundary = createCoreWorkerBoundary(Promise.resolve(core));
  const port = new FakePort();
  boundary.connect(port);

  void port.send({
    id: 1,
    call: { method: 'members.list', params: { room_id: '!room', memberships: [] } },
  });
  await port.send({ id: 2, ping: true });

  expect(port.messages).toEqual([{ id: 2, pong: true }]);
});

const subscribeTimeline = (roomId: string) => ({
  method: 'timeline.subscribe',
  params: { room_id: roomId, focus: { kind: 'live' as const }, hidden_events: false },
});

test('sends the subscription snapshot before startup events buffered for its port', async () => {
  let emit = (() => {}) as (json: string) => void;
  const core = fakeCore((method) => {
    if (method === 'timeline.subscribe') {
      emit(
        JSON.stringify([
          {
            type: 'timeline_pagination',
            subscription: 7,
            loading: true,
            reached_start: false,
          },
        ])
      );
      return Promise.resolve(JSON.stringify({ subscription: 7, items: [] }));
    }
    return Promise.resolve('null');
  });
  const boundary = createCoreWorkerBoundary(Promise.resolve(core));
  emit = boundary.handleEvent;
  const first = new FakePort();
  const second = new FakePort();
  boundary.connect(first);
  boundary.connect(second);

  await first.send({ id: 1, call: subscribeTimeline('!room') });

  expect(first.messages).toEqual([
    { id: 1, ok: { subscription: 7, items: [] } },
    {
      events: [
        { type: 'timeline_pagination', subscription: 7, loading: true, reached_start: false },
      ],
    },
  ]);
  expect(second.messages).toEqual([]);
});

test('a core failure reaches one page, so it is reported once', () => {
  const boundary = createCoreWorkerBoundary(Promise.resolve(fakeCore(() => Promise.resolve('{}'))));
  const first = new FakePort();
  const second = new FakePort();
  boundary.connect(first);
  boundary.connect(second);
  const failure = {
    type: 'failure',
    log_id: 'e1',
    context: 'join_room',
    report: { frames: [], http: null, span_trace: null },
  };

  boundary.handleEvent(JSON.stringify([failure, { type: 'sync_status', status: 'running' }]));

  const status = { events: [{ type: 'sync_status', status: 'running' }] };
  expect(first.messages).toEqual([status, { events: [failure] }]);
  expect(second.messages).toEqual([status]);
});

test('forwards a core batch as one message per port', async () => {
  const boundary = createCoreWorkerBoundary(
    Promise.resolve(fakeCore(() => Promise.resolve(JSON.stringify({ subscription: 7, items: [] }))))
  );
  const owner = new FakePort();
  boundary.connect(owner);
  await owner.send({ id: 1, call: subscribeTimeline('!room') });
  owner.messages.length = 0;

  boundary.handleEvent(
    JSON.stringify([
      { type: 'timeline_diff', subscription: 7, diffs: [] },
      { type: 'timeline_diff', subscription: 7, diffs: [] },
      { type: 'sync_status', status: 'running' },
      { type: 'timeline_pagination', subscription: 7, loading: false, reached_start: false },
    ])
  );

  expect(owner.messages).toEqual([
    { events: [{ type: 'sync_status', status: 'running' }] },
    {
      events: [
        { type: 'timeline_diff', subscription: 7, diffs: [] },
        { type: 'timeline_diff', subscription: 7, diffs: [] },
        { type: 'timeline_pagination', subscription: 7, loading: false, reached_start: false },
      ],
    },
  ]);
});

test.each([false, true])(
  'startup overflow resubscribes with a fresh snapshot (repeated: %s)',
  async (repeated) => {
    let emit = (() => {}) as (json: string) => void;
    let subscriptions = 0;
    const released: number[] = [];
    const core = fakeCore((method, params) => {
      if (method === 'timeline.unsubscribe') {
        const { subscription } = JSON.parse(params) as { subscription?: number };
        if (subscription === undefined) throw new Error('Missing subscription');
        released.push(subscription);
        return Promise.resolve('null');
      }
      subscriptions += 1;
      const subscription = subscriptions;
      const overflow = repeated || subscriptions === 1;
      emit(
        JSON.stringify(
          Array.from({ length: overflow ? 101 : 1 }, () => ({
            type: 'timeline_diff',
            subscription,
            diffs: [{ op: 'clear' }],
          }))
        )
      );
      return Promise.resolve(JSON.stringify({ subscription, items: [] }));
    });
    const boundary = createCoreWorkerBoundary(Promise.resolve(core));
    emit = boundary.handleEvent;
    const port = new FakePort();
    boundary.connect(port);
    await port.send({ id: 1, call: subscribeTimeline('!room') });
    expect(subscriptions).toBe(repeated ? 3 : 2);
    expect(released).toEqual(repeated ? [1, 2, 3] : [1]);
    if (repeated) {
      expect(port.messages).toHaveLength(1);
      expect(port.messages[0]).toHaveProperty('id', 1);
      expect(port.messages[0]).toHaveProperty('err.code', 'failed');
    } else {
      expect(port.messages).toEqual([
        { id: 1, ok: { subscription: 2, items: [] } },
        { events: [{ type: 'timeline_diff', subscription: 2, diffs: [{ op: 'clear' }] }] },
      ]);
    }
  }
);

test('denies cross-port pagination and unsubscribe without calling the core', async () => {
  const calls: string[] = [];
  const boundary = createCoreWorkerBoundary(
    Promise.resolve(
      fakeCore((method) => {
        calls.push(method);
        return Promise.resolve(JSON.stringify({ subscription: 7, items: [] }));
      })
    )
  );
  const owner = new FakePort();
  const other = new FakePort();
  boundary.connect(owner);
  boundary.connect(other);
  await owner.send({ id: 1, call: subscribeTimeline('!room') });

  await other.send({
    id: 2,
    call: {
      method: 'timeline.paginate',
      params: { subscription: 7, direction: 'backward', count: 20 },
    },
  });
  await other.send({
    id: 3,
    call: { method: 'timeline.unsubscribe', params: { subscription: 7 } },
  });

  expect(calls).toHaveLength(1);
  expect(other.messages).toEqual([
    { id: 2, err: { code: 'denied' } },
    { id: 3, err: { code: 'denied' } },
  ]);
});

test('cleans up active and pending subscriptions when their ports close', async () => {
  let resolveSubscribe: ((value: string) => void) | undefined;
  const calls: { method: string; params: unknown }[] = [];
  const boundary = createCoreWorkerBoundary(
    Promise.resolve(
      fakeCore((method, params) => {
        calls.push({ method, params: JSON.parse(params) });
        if (calls.length === 1)
          return Promise.resolve(JSON.stringify({ subscription: 7, items: [] }));
        if (calls.length === 2) return new Promise((resolve) => (resolveSubscribe = resolve));
        return Promise.resolve('null');
      })
    )
  );
  const active = new FakePort();
  const pending = new FakePort();
  boundary.connect(active);
  boundary.connect(pending);
  await active.send({ id: 1, call: subscribeTimeline('!active') });
  await pending.send({ id: 2, call: subscribeTimeline('!pending') });

  active.onmessageerror?.({} as MessageEvent);
  pending.onmessageerror?.({} as MessageEvent);
  resolveSubscribe?.(JSON.stringify({ subscription: 8, items: [] }));
  await new Promise((resolve) => setTimeout(resolve));

  expect(calls).toEqual([
    subscribeTimeline('!active'),
    subscribeTimeline('!pending'),
    { method: 'timeline.unsubscribe', params: { subscription: 7 } },
    { method: 'timeline.unsubscribe', params: { subscription: 8 } },
  ]);
  expect(active.messages).toHaveLength(1);
  expect(pending.messages).toEqual([]);
});

test('releases a core view when its page unsubscribes, closes, or closes while opening', async () => {
  const released: number[] = [];
  const opening: ((response: string) => void)[] = [];
  const boundary = createCoreWorkerBoundary(
    Promise.resolve(
      fakeCore((method, params) => {
        if (method === 'members.subscribe') return new Promise((resolve) => opening.push(resolve));
        released.push((JSON.parse(params) as { subscription: number }).subscription);
        return Promise.resolve('null');
      })
    )
  );
  const open = (id: number) => ({
    id,
    call: { method: 'members.subscribe', params: { room_id: '!room' } },
  });
  const port = new FakePort();
  boundary.connect(port);
  await port.send(open(1));
  await port.send(open(2));
  await port.send(open(3));
  opening[0](JSON.stringify({ subscription: 7, members: [] }));
  opening[1](JSON.stringify({ subscription: 8, members: [] }));
  await new Promise((resolve) => setTimeout(resolve));

  await port.send({ id: 4, call: { method: 'timeline.unsubscribe', params: { subscription: 7 } } });
  expect(port.messages).toContainEqual({ id: 4, ok: null });
  expect(released).toEqual([7]);

  await port.send({ disconnect: true });
  opening[2](JSON.stringify({ subscription: 9, members: [] }));
  await new Promise((resolve) => setTimeout(resolve));
  expect(released).toEqual([7, 8, 9]);
});

test('a panic reaches every port and later commands fail instead of hanging', async () => {
  const boundary = createCoreWorkerBoundary(Promise.resolve(fakeCore(() => new Promise(() => {}))));
  const first = new FakePort();
  const second = new FakePort();
  boundary.connect(first);
  boundary.connect(second);

  boundary.handlePanic('index out of bounds');
  await first.send({ id: 1, call: { method: 'session.restore', params: {} } });

  expect(second.messages).toEqual([{ panic: { message: 'index out of bounds' } }]);
  expect(first.messages).toEqual([
    { panic: { message: 'index out of bounds' } },
    { id: 1, err: transportFailure('core panicked: index out of bounds') },
  ]);
});

test('a reset request stops the core before answering, then terminates the worker', async () => {
  const terminate = vi.fn();
  let answeredBeforeStop = false;
  const port = new FakePort();
  const stop = vi.fn(() => {
    answeredBeforeStop = port.messages.length > 0;
    return Promise.resolve();
  });
  const boundary = createCoreWorkerBoundary(
    Promise.resolve(fakeCore(() => Promise.resolve('{}'))),
    undefined,
    terminate,
    undefined,
    stop
  );
  boundary.connect(port);

  await port.onmessage?.({ data: { id: 1, reset: true } } as MessageEvent<WorkerRequest>);

  expect(stop).toHaveBeenCalledOnce();
  expect(answeredBeforeStop).toBe(false);
  expect(terminate).toHaveBeenCalledTimes(1);
  expect(port.messages).toEqual([{ id: 1, uri: null }]);
});

test('a reset request fails while another port is connected', () => {
  const terminate = vi.fn();
  const boundary = createCoreWorkerBoundary(
    Promise.resolve(fakeCore(() => Promise.resolve('{}'))),
    undefined,
    terminate
  );
  const first = new FakePort();
  const second = new FakePort();
  boundary.connect(first);
  boundary.connect(second);

  first.onmessage?.({ data: { id: 1, reset: true } } as MessageEvent<WorkerRequest>);

  expect(terminate).not.toHaveBeenCalled();
  expect(first.messages).toEqual([
    { id: 1, err: transportFailure('close other Sable tabs before resetting the cache') },
  ]);
  expect(second.messages).toEqual([]);
});

describe('foreground across tabs', () => {
  const foregroundCalls = (call: ReturnType<typeof vi.fn<WorkerCore['call']>>) =>
    call.mock.calls
      .filter(([method]) => method === 'session.set_app_in_foreground')
      .map(([, params]) => (JSON.parse(params) as { foreground: boolean }).foreground);

  test('a hidden page cannot background the app while another page is visible', async () => {
    const call = vi.fn<WorkerCore['call']>(() => Promise.resolve('null'));
    const boundary = createCoreWorkerBoundary(Promise.resolve(fakeCore(call)));
    const first = new FakePort();
    const second = new FakePort();
    boundary.connect(first);
    boundary.connect(second);
    await first.send({ visible: true });
    await second.send({ visible: false });
    await second.send({
      id: 1,
      call: { method: 'session.set_app_in_foreground', params: { foreground: false } },
    });
    expect(foregroundCalls(call)).toEqual([true]);
    expect(second.messages).toEqual([{ id: 1, ok: null }]);
  });

  test('closing the last visible page backgrounds the app', async () => {
    const call = vi.fn<WorkerCore['call']>(() => Promise.resolve('null'));
    const boundary = createCoreWorkerBoundary(Promise.resolve(fakeCore(call)));
    const first = new FakePort();
    const second = new FakePort();
    boundary.connect(first);
    boundary.connect(second);
    await first.send({ visible: true });
    await second.send({ visible: false });
    await first.send({ disconnect: true });
    expect(first.onmessage).toBeNull();
    await second.send({ visible: true });
    expect(foregroundCalls(call)).toEqual([true, false, true]);
  });

  test('cache reset drains foreground updates before closing the stores', async () => {
    const pending = Promise.withResolvers<string>();
    const call = vi.fn<WorkerCore['call']>(() => pending.promise);
    const stop = vi.fn(() => Promise.resolve());
    const boundary = createCoreWorkerBoundary(
      Promise.resolve(fakeCore(call)),
      undefined,
      undefined,
      undefined,
      stop
    );
    const port = new FakePort();
    boundary.connect(port);
    await port.send({ visible: true });
    const resetting = port.onmessage?.({
      data: { id: 2, reset: true },
    } as MessageEvent<WorkerRequest>);
    await Promise.resolve();
    expect(stop).not.toHaveBeenCalled();
    pending.resolve('null');
    await resetting;
    expect(stop).toHaveBeenCalledOnce();
    expect(port.onmessage).toBeNull();
  });
});

describe('sync activity', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function setup() {
    const core = fakeCore();
    const setActive = vi.fn(() => Promise.resolve());
    core.setActive = setActive;
    const boundary = createCoreWorkerBoundary(Promise.resolve(core));
    const first = new FakePort();
    const second = new FakePort();
    boundary.connect(first);
    boundary.connect(second);
    return { boundary, first, second, setActive };
  }

  const send = (port: FakePort, request: WorkerRequest) =>
    port.onmessage?.({ data: request } as MessageEvent<WorkerRequest>);

  test('keeps syncing while every tab is hidden or closed', async () => {
    const { first, second, setActive } = setup();

    send(first, { visible: false });
    send(second, { visible: false });
    send(second, { disconnect: true });
    await vi.advanceTimersByTimeAsync(60_000);

    expect(setActive).not.toHaveBeenCalled();
  });

  test('a tab becoming visible retries sync at once', async () => {
    const { second, setActive } = setup();

    send(second, { visible: true });
    await vi.advanceTimersByTimeAsync(0);

    expect(setActive).toHaveBeenCalledExactlyOnceWith(true);
  });
});
