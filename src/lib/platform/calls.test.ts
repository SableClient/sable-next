import { expect, test, vi } from 'vitest';

const plugin = vi.hoisted(() => ({
  getNativeCallState: vi.fn<() => Promise<{ callId: string | null }>>(),
  disconnectNativeCall: vi.fn(() => Promise.resolve()),
}));
vi.mock('@sableclient/tauri-plugin-livekit-mobile', () => plugin);
vi.mock('./os.js', () => ({ isIos: () => false, isNativeMobile: () => true }));

import { endOrphanedNativeCall } from './calls.js';

test('a native call the previous page left running is ended', async () => {
  plugin.getNativeCallState.mockResolvedValueOnce({ callId: null });
  await endOrphanedNativeCall();
  expect(plugin.disconnectNativeCall).not.toHaveBeenCalled();

  plugin.getNativeCallState.mockResolvedValueOnce({ callId: '7' });
  await endOrphanedNativeCall();
  expect(plugin.disconnectNativeCall).toHaveBeenCalledExactlyOnceWith({ callId: '7' });
});
