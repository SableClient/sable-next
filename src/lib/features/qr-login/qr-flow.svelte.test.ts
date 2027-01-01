// @vitest-environment happy-dom

import { afterEach, expect, test, vi } from 'vitest';

import type { CoreEvent } from '#src/generated/protocol';
import { CoreError } from '#src/transport';

import { QrFlow, type QrFlowCore } from './qr-flow.svelte';

afterEach(() => {
  vi.restoreAllMocks();
});

function fakeCore() {
  let listener: ((event: CoreEvent) => void) | null = null;
  const core = {
    subscribeEvents: vi.fn((next: (event: CoreEvent) => void) => {
      listener = next;
      return () => {
        listener = null;
      };
    }),
    auth: {
      startQrLogin: vi.fn(() => Promise.resolve()),
      finishQrLogin: vi.fn(() => Promise.resolve()),
    },
    rpc: {
      auth: {
        startQrGrant: vi.fn(() => Promise.resolve(null)),
        qrCheckCode: vi.fn(() => Promise.resolve(null)),
        qrGrantContinue: vi.fn(() => Promise.resolve(null)),
        cancelQr: vi.fn(() => Promise.resolve(null)),
      },
    },
  } satisfies QrFlowCore;
  const emit = (event: CoreEvent) => {
    listener?.(event);
  };
  return { core, emit };
}

test('a new device scanning a code signs in against the homeserver the code names', async () => {
  const { core } = fakeCore();
  const flow = new QrFlow(
    core,
    () => 'login',
    () => ({
      homeserver: () => 'example.org',
      redirectUri: () => 'https://app.example/callback',
      canShowCode: () => true,
    })
  );

  await flow.scanned(new Uint8Array([1, 2, 3]));

  expect(core.auth.startQrLogin).toHaveBeenCalledWith(
    'example.org',
    'https://app.example/callback',
    'AQID'
  );
});

test('progress follows the core, and signing in finishes the session', async () => {
  const { core, emit } = fakeCore();
  const onSignedIn = vi.fn();
  const flow = new QrFlow(
    core,
    () => 'login',
    () => null,
    onSignedIn
  );
  const stop = flow.listen();

  emit({ type: 'qr_login', grant: false, progress: { stage: 'enter_check_code' } });
  expect(flow.progress).toEqual({ stage: 'enter_check_code' });

  emit({ type: 'qr_login', grant: true, progress: { stage: 'done' } });
  expect(flow.progress).toEqual({ stage: 'enter_check_code' });

  emit({
    type: 'qr_login',
    grant: false,
    progress: { stage: 'signed_in', user_id: '@ana:example.org' },
  });
  await vi.waitFor(() => {
    expect(onSignedIn).toHaveBeenCalled();
  });
  expect(core.auth.finishQrLogin).toHaveBeenCalledWith('@ana:example.org');
  stop();
  expect(core.rpc.auth.cancelQr).toHaveBeenCalled();
});

test('a signed-in device lets another one in by showing a code', async () => {
  const { core } = fakeCore();
  const flow = new QrFlow(core, () => 'grant');

  await flow.showCode();
  await flow.submitCheckCode(42);
  await flow.continueGrant(true);

  expect(core.rpc.auth.startQrGrant).toHaveBeenCalledWith({ scanned: null });
  expect(core.rpc.auth.qrCheckCode).toHaveBeenCalledWith({ code: 42 });
  expect(core.rpc.auth.qrGrantContinue).toHaveBeenCalledWith({ confirm: true });
});

test('continues the grant when the other device confirms the check code', async () => {
  const { core, emit } = fakeCore();
  const flow = new QrFlow(core, () => 'grant');
  const stop = flow.listen();

  emit({
    type: 'qr_login',
    grant: true,
    progress: { stage: 'waiting_for_auth', verification_uri: 'https://auth.example/approve' },
  });

  await vi.waitFor(() => {
    expect(core.rpc.auth.qrGrantContinue).toHaveBeenCalledWith({ confirm: true });
  });
  stop();
});

test('waits for the user to come back from the approval browser before continuing', () => {
  const { core, emit } = fakeCore();
  const flow = new QrFlow(
    core,
    () => 'grant',
    undefined,
    undefined,
    () => true
  );
  const stop = flow.listen();
  let visibility: DocumentVisibilityState = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  const turn = (next: DocumentVisibilityState) => {
    visibility = next;
    document.dispatchEvent(new Event('visibilitychange'));
  };

  emit({
    type: 'qr_login',
    grant: true,
    progress: { stage: 'waiting_for_auth', verification_uri: 'https://auth.example/approve' },
  });
  turn('visible');
  expect(core.rpc.auth.qrGrantContinue).not.toHaveBeenCalled();

  turn('hidden');
  turn('visible');
  turn('hidden');
  turn('visible');

  expect(core.rpc.auth.qrGrantContinue).toHaveBeenCalledExactlyOnceWith({ confirm: true });
  stop();
});

test('continues at once when the approval page opens beside the app', () => {
  const { core, emit } = fakeCore();
  const flow = new QrFlow(
    core,
    () => 'grant',
    undefined,
    undefined,
    () => true
  );
  const stop = flow.listen();
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');

  flow.approvalBesideApp();
  expect(core.rpc.auth.qrGrantContinue).not.toHaveBeenCalled();

  emit({
    type: 'qr_login',
    grant: true,
    progress: { stage: 'waiting_for_auth', verification_uri: 'https://auth.example/approve' },
  });
  flow.approvalBesideApp();
  flow.approvalBesideApp();
  document.dispatchEvent(new Event('visibilitychange'));

  expect(core.rpc.auth.qrGrantContinue).toHaveBeenCalledExactlyOnceWith({ confirm: true });
  stop();
});

test('a refused step is reported as a failure', async () => {
  const { core } = fakeCore();
  core.rpc.auth.startQrGrant.mockRejectedValue(new Error('no session'));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const flow = new QrFlow(core, () => 'grant');

  await flow.showCode();

  expect(flow.progress).toEqual({ stage: 'failed', reason: 'other' });
});

test('a code from the wrong side is named as such', async () => {
  const { core } = fakeCore();
  core.rpc.auth.startQrGrant.mockRejectedValue(new CoreError({ code: 'denied' }));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const flow = new QrFlow(core, () => 'grant');

  await flow.scanned(new Uint8Array([1]));

  expect(flow.progress).toEqual({ stage: 'failed', reason: 'wrong_code' });
  expect(core.rpc.auth.cancelQr).toHaveBeenCalled();
});

test('a second press while a step is in flight sends nothing', async () => {
  const { core } = fakeCore();
  const answer = Promise.withResolvers<null>();
  core.rpc.auth.qrCheckCode.mockReturnValue(answer.promise);
  const flow = new QrFlow(core, () => 'grant');

  const first = flow.submitCheckCode(42);
  await flow.submitCheckCode(42);
  answer.resolve(null);
  await first;

  expect(core.rpc.auth.qrCheckCode).toHaveBeenCalledOnce();
  expect(flow.progress).toBeNull();
});
