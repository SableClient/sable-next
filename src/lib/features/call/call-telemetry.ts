import * as Sentry from '@sentry/sveltekit';

import { commandErrorCode } from './command-error';
import { TransportDisconnectError } from './call-transport';

type Attribute = string | number | boolean;
type Attributes = Record<string, Attribute>;
type Outcome = 'connected' | 'failed' | 'cancelled' | 'ended';

const safeErrorNames = new Set([
  'AbortError',
  'Error',
  'NotAllowedError',
  'NotFoundError',
  'NotReadableError',
  'OperationError',
  'TimeoutError',
  'TypeError',
]);

const expectedDeviceErrors = new Set(['AbortError', 'NotAllowedError', 'NotFoundError']);

const expectedDisconnectReasons = new Set([
  'CLIENT_INITIATED',
  'DUPLICATE_IDENTITY',
  'PARTICIPANT_REMOVED',
  'ROOM_CLOSED',
  'ROOM_DELETED',
]);

// Codes the core or the native plugin already classified as an outcome the
// homeserver, the room or the device caused.
const expectedCommandCodes = new Set([
  'denied',
  'no_call_focus',
  'not_logged_in',
  'rate_limited',
  'unavailable',
  'unsupported',
]);

export const isExpectedDeviceError = (name: string): boolean => expectedDeviceErrors.has(name);

const safeCodes = new Set([
  'busy',
  'cancelled',
  'connect_failed',
  'disconnected',
  'failed',
  'invalid_request',
  'media_failed',
  'no_call_focus',
  'not_logged_in',
  'own-key-failed',
  'own-key-timeout',
  'permission_denied',
  'transport-not-connected',
  'unavailable',
  'unexpected',
]);

export const safeCallCode = (code: string): string => (safeCodes.has(code) ? code : 'unknown');

const safeMessages = new Map([
  ['e2ee-unsupported', 'code.e2ee-unsupported'],
  ['key-import-failed', 'code.key-import-failed'],
  ['native-transport-skipped', 'code.native-transport-skipped'],
  ['own-key-failed', 'code.own-key-failed'],
  ['own-key-timeout', 'code.own-key-timeout'],
  ['signaling-error', 'code.signaling-error'],
  ['transport-not-connected', 'code.transport-not-connected'],
]);

const attemptId = (): string => crypto.randomUUID();

const errorCategory = (error: unknown): string => {
  if (error instanceof TransportDisconnectError) return `disconnect.${error.reason}`;
  if (error && typeof error === 'object') {
    const code = 'code' in error && typeof error.code === 'string' ? error.code : undefined;
    if (code && safeCodes.has(code)) return `code.${code}`;

    const detail = 'detail' in error && typeof error.detail === 'object' && error.detail;
    const detailCode =
      detail && 'code' in detail && typeof detail.code === 'string' ? detail.code : undefined;
    if (detailCode) return `code.${detailCode}`;
  }
  if (error instanceof Error) {
    const messageCategory = safeMessages.get(error.message);
    if (messageCategory) return messageCategory;
    if (safeErrorNames.has(error.name)) return `error.${error.name}`;
  }
  return 'error.unknown';
};

const logIdOf = (error: unknown): string | undefined => {
  if (!error || typeof error !== 'object' || !('detail' in error)) return undefined;
  const detail = error.detail;
  return detail &&
    typeof detail === 'object' &&
    'log_id' in detail &&
    typeof detail.log_id === 'string'
    ? detail.log_id
    : undefined;
};

const httpOf = (error: unknown): { status?: number; errcode?: string } => {
  if (!error || typeof error !== 'object' || !('detail' in error)) return {};
  const detail = error.detail as {
    report?: { http?: { status: unknown; errcode: unknown } | null };
  };
  const http = detail.report?.http;
  return {
    status: typeof http?.status === 'number' ? http.status : undefined,
    errcode: typeof http?.errcode === 'string' ? http.errcode : undefined,
  };
};

export type CallFailureDetail = {
  stage: string;
  cause: string;
  httpStatus?: number;
  httpErrcode?: string;
  logId?: string;
};

export type CallTimelineEntry = {
  at: number;
  stage: string;
  outcome: 'pending' | 'ok' | 'failed' | 'event' | 'error';
  ms?: number;
  stalled?: boolean;
  cause?: string;
  data?: Attributes;
};

const TIMELINE_LIMIT = 100;
const STALL_MS = 20_000;

const isExpected = (error: unknown): boolean => {
  if (error instanceof TransportDisconnectError) return expectedDisconnectReasons.has(error.reason);
  const code = commandErrorCode(error);
  if (code !== null && expectedCommandCodes.has(code)) return true;
  return error instanceof Error && expectedDeviceErrors.has(error.name);
};

export class CallTelemetry {
  readonly attemptId: string;
  readonly #attributes: Attributes;
  readonly #root: Sentry.Span;
  readonly #reportedFailures = new Set<string>();
  readonly #failedStages = new WeakMap<object, string>();
  #joining = true;
  #finished = false;
  #reported = false;
  #failedStage: string | undefined;
  #failureDetail: CallFailureDetail | undefined;
  readonly #startedAt = Date.now();
  readonly #timeline: (CallTimelineEntry & { startedAt: number })[] = [];

  constructor(attributes: Attributes = {}) {
    this.attemptId = attemptId();
    this.#attributes = { ...attributes, 'call.attempt_id': this.attemptId };
    this.#root = Sentry.startInactiveSpan({
      name: 'call.join',
      op: 'call.join',
      parentSpan: null,
      attributes: this.#attributes,
    });
  }

  async step<T>(stage: string, action: () => Promise<T>, attributes: Attributes = {}): Promise<T> {
    const span = Sentry.startInactiveSpan({
      name: stage,
      op: stage,
      parentSpan: this.#joining ? this.#root : null,
      attributes: { ...this.#attributes, ...attributes },
    });
    const entry = this.#record({ stage, outcome: 'pending' });
    const stall = setTimeout(() => {
      entry.stalled = true;
      this.#reportStall(stage, attributes);
    }, STALL_MS);
    try {
      const result = await action();
      span.setStatus({ code: 1 });
      entry.outcome = 'ok';
      return result;
    } catch (error) {
      span.setStatus({ code: 2 });
      entry.outcome = 'failed';
      this.failure(stage, error, attributes);
      throw error;
    } finally {
      clearTimeout(stall);
      entry.ms = Date.now() - entry.startedAt;
      span.end();
    }
  }

  get timeline(): CallTimelineEntry[] {
    const now = Date.now();
    return this.#timeline.map(({ startedAt, ...entry }) =>
      entry.outcome === 'pending' ? { ...entry, ms: now - startedAt } : entry
    );
  }

  #record(entry: Omit<CallTimelineEntry, 'at'>): CallTimelineEntry & { startedAt: number } {
    const startedAt = Date.now();
    const recorded = { ...entry, at: startedAt - this.#startedAt, startedAt };
    this.#timeline.push(recorded);
    if (this.#timeline.length > TIMELINE_LIMIT) this.#timeline.shift();
    return recorded;
  }

  // A step that never settles leaves no span and no event, so a hung join would
  // otherwise never reach Sentry.
  #reportStall(stage: string, attributes: Attributes): void {
    const key = `stall:${stage}`;
    if (this.#reportedFailures.has(key)) return;
    this.#reportedFailures.add(key);
    Sentry.withActiveSpan(this.#root, () => {
      Sentry.captureException(new Error(`Call stalled: ${stage}`), {
        level: 'warning',
        contexts: { call: { ...this.#attributes, ...attributes, 'call.stage': stage } },
        fingerprint: ['call', 'stall', stage],
        tags: { 'call.stage': stage },
      });
    });
  }

  event(stage: string, attributes: Attributes = {}): void {
    this.#record({ stage, outcome: 'event', data: attributes });
    Sentry.addBreadcrumb({
      category: 'call',
      level: 'info',
      message: stage,
      data: { ...this.#attributes, ...attributes },
    });
    const span = Sentry.startInactiveSpan({
      name: stage,
      op: stage,
      parentSpan: this.#joining ? this.#root : null,
      attributes: { ...this.#attributes, ...attributes },
    });
    span.setStatus({ code: 1 });
    span.end();
  }

  // A failed step is context for the call's outcome, not an error of its own. It stays on
  // the trace and as a breadcrumb until terminal() decides the call itself failed.
  failure(stage: string, error: unknown, attributes: Attributes = {}): void {
    if (error && typeof error === 'object') {
      if (this.#failedStages.has(error)) return;
      this.#failedStages.set(error, stage);
    }
    this.#failedStage ??= stage;
    const category = errorCategory(error);
    this.#record({ stage, outcome: 'error', cause: category });
    const key = `${stage}:${category}:${attributes['call.backend_id'] ?? ''}:${attributes['call.participant_index'] ?? ''}`;
    if (this.#reportedFailures.has(key)) return;
    this.#reportedFailures.add(key);

    const logId = logIdOf(error);
    const data = {
      ...this.#attributes,
      ...attributes,
      'call.stage': stage,
      'call.error_category': category,
      ...(logId ? { 'call.log_id': logId } : {}),
    };
    Sentry.addBreadcrumb({
      category: 'call',
      level: isExpected(error) ? 'info' : 'error',
      message: `${stage} failed`,
      data,
    });
    const span = Sentry.startInactiveSpan({
      name: 'call.failure',
      op: 'call.failure',
      parentSpan: null,
      attributes: data,
      links: [
        { context: this.#root.spanContext(), attributes: { 'sentry.link.type': 'previous_trace' } },
      ],
    });
    span.setStatus({ code: 2 });
    span.end();
  }

  // The call could not be joined or ended abnormally. Reports one event per call
  // carrying the real cause, unless that cause is an expected outcome.
  terminal(stage: string, error: unknown, attributes: Attributes = {}): void {
    this.failure(stage, error, attributes);
    const failedStage =
      (error !== null && typeof error === 'object' ? this.#failedStages.get(error) : undefined) ??
      stage;
    const category = errorCategory(error);
    const logId = logIdOf(error);
    const http = httpOf(error);
    this.#failureDetail ??= {
      stage: failedStage,
      cause: commandErrorCode(error) ?? category,
      httpStatus: http.status,
      httpErrcode: http.errcode,
      logId,
    };
    if (this.#reported || isExpected(error)) return;
    this.#reported = true;

    Sentry.withActiveSpan(this.#root, () => {
      Sentry.captureException(new Error(`Call failed: ${failedStage}`), {
        contexts: {
          call: {
            ...this.#attributes,
            ...attributes,
            'call.stage': failedStage,
            'call.error_category': category,
            ...(logId ? { 'call.log_id': logId } : {}),
          },
        },
        fingerprint: ['call', failedStage, category],
        tags: { 'call.stage': failedStage, 'call.error_category': category },
      });
    });
  }

  // The call stays up but part of it does not work, like a microphone that never
  // publishes. Reported once per stage and cause, as a warning when it was refused.
  degraded(stage: string, error: unknown, attributes: Attributes = {}): void {
    this.failure(stage, error, attributes);
    const category = errorCategory(error);
    const key = `degraded:${stage}:${category}`;
    if (this.#reportedFailures.has(key)) return;
    this.#reportedFailures.add(key);
    Sentry.withActiveSpan(this.#root, () => {
      Sentry.captureException(new Error(`Call degraded: ${stage}`), {
        level: isExpected(error) ? 'warning' : 'error',
        contexts: {
          call: {
            ...this.#attributes,
            ...attributes,
            'call.stage': stage,
            'call.error_category': category,
          },
        },
        fingerprint: ['call', 'degraded', stage, category],
        tags: { 'call.stage': stage, 'call.error_category': category },
      });
    });
  }

  get failureDetail(): CallFailureDetail | undefined {
    return this.#failureDetail;
  }

  finish(outcome: Outcome): void {
    if (this.#finished) return;
    this.#finished = true;
    this.#joining = false;
    this.#root.setAttributes({
      'call.outcome': outcome,
      ...(this.#failedStage ? { 'call.failed_stage': this.#failedStage } : {}),
    });
    this.#root.setStatus({ code: outcome === 'failed' ? 2 : 1 });
    this.#root.end();
  }
}
