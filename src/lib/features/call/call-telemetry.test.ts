import { beforeEach, expect, test, vi } from 'vitest';

const telemetryMock = vi.hoisted(() => ({
  addBreadcrumb: vi.fn(),
  captureException: vi.fn(),
  spans: [] as { options: Record<string, unknown>; end: ReturnType<typeof vi.fn> }[],
}));

vi.mock('@sentry/sveltekit', () => ({
  addBreadcrumb: telemetryMock.addBreadcrumb,
  captureException: telemetryMock.captureException,
  startInactiveSpan: vi.fn((options: Record<string, unknown>) => {
    const span = {
      options,
      end: vi.fn(),
      spanContext: vi.fn(() => ({ spanId: 'root-span', traceId: 'root-trace' })),
      setAttributes: vi.fn(),
      setStatus: vi.fn(),
    };
    telemetryMock.spans.push({ options, end: span.end });
    return span;
  }),
  withActiveSpan: vi.fn((_span: unknown, callback: () => void) => {
    callback();
  }),
}));

import { CallTelemetry } from './call-telemetry';
import { TransportDisconnectError } from './call-transport';

beforeEach(() => {
  telemetryMock.spans.length = 0;
  telemetryMock.captureException.mockClear();
  telemetryMock.addBreadcrumb.mockClear();
});

test('records a bounded sanitized failure with the attempt correlation', async () => {
  const telemetry = new CallTelemetry();
  const secret = 'wss://sfu.example.org?token=super-secret';

  await expect(
    telemetry.step('call.transport.connect', () => Promise.reject(new Error(secret)))
  ).rejects.toThrow(secret);
  telemetry.terminal('call.transport.connect', new Error(secret));
  telemetry.finish('failed');

  expect(telemetryMock.captureException).toHaveBeenCalledOnce();
  const [error, context] = telemetryMock.captureException.mock.calls[0] as [
    { message: string },
    { contexts: { call: Record<string, unknown> } },
  ];
  expect(error.message).toBe('Call failed: call.transport.connect');
  expect(context.contexts.call).toMatchObject({
    'call.stage': 'call.transport.connect',
    'call.error_category': 'error.Error',
    'call.attempt_id': telemetry.attemptId,
  });
  expect(JSON.stringify(telemetryMock.captureException.mock.calls)).not.toContain(secret);
  expect(telemetryMock.spans[1].end).toHaveBeenCalledOnce();
});

test('records a safe native command code without its private detail', () => {
  const telemetry = new CallTelemetry();
  const privateDetail = 'https://sfu.example.org/provision?token=super-secret';
  const error = Object.assign(new Error(privateDetail), {
    detail: { code: 'connect_failed' },
  });

  telemetry.terminal('call.signaling.join', error);

  const [, context] = telemetryMock.captureException.mock.calls[0] as [
    Error,
    { contexts: { call: Record<string, unknown> } },
  ];
  expect(context.contexts.call).toMatchObject({
    'call.stage': 'call.signaling.join',
    'call.error_category': 'code.connect_failed',
  });
  expect(JSON.stringify(telemetryMock.captureException.mock.calls)).not.toContain(privateDetail);
});

test.each(['CLIENT_INITIATED', 'ROOM_DELETED', 'PARTICIPANT_REMOVED'])(
  'does not report a %s disconnect as a failed call',
  (reason) => {
    const telemetry = new CallTelemetry();

    telemetry.terminal('call.transport.disconnected', new TransportDisconnectError(reason));

    expect(telemetryMock.captureException).not.toHaveBeenCalled();
  }
);
