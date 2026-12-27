import { afterEach, expect, test, vi } from 'vitest';

const { invoke, osType } = vi.hoisted(() => ({ invoke: vi.fn(), osType: vi.fn() }));

vi.mock('@tauri-apps/api/core', () => ({ invoke, isTauri: () => true }));
vi.mock('@tauri-apps/plugin-os', () => ({ type: osType }));

import { invokeBytes, rawInvoke } from './raw-invoke.js';

afterEach(() => {
  invoke.mockReset();
  osType.mockReset();
  vi.unstubAllGlobals();
});

test.each(['send_attachment', 'send_gallery', 'upload_media'])(
  'sends %s through Android JSON IPC',
  async (command) => {
    vi.stubGlobal('window', {});
    osType.mockReturnValue('android');
    invoke.mockResolvedValue(undefined);

    await rawInvoke(command, new Uint8Array([0, 1, 255]), { filename: 'été.png' });

    expect(invoke).toHaveBeenCalledWith(`${command}_base64`, {
      request: { bytes: 'AAH/', headers: { filename: '%C3%A9t%C3%A9.png' } },
    });
  }
);

test('keeps non-attachment raw commands unchanged on Android', async () => {
  vi.stubGlobal('window', {});
  osType.mockReturnValue('android');
  invoke.mockResolvedValue(undefined);

  const bytes = new Uint8Array([0, 1, 255]);
  await rawInvoke('save_media_to_photos', bytes, { filename: 'image.png' });

  expect(invoke).toHaveBeenCalledWith('save_media_to_photos', bytes, {
    headers: { filename: 'image.png' },
  });
});

const PIECE = 4 * 1024 * 1024;

test('sends a large attachment to Android in pieces', async () => {
  vi.stubGlobal('window', {});
  osType.mockReturnValue('android');
  invoke.mockResolvedValue(undefined);

  await rawInvoke('send_attachment', new Uint8Array(PIECE + 1).fill(7), {});

  const calls = invoke.mock.calls as [string, Record<string, unknown>][];
  expect(calls.map(([command]) => command)).toEqual([
    'transfer_write',
    'transfer_write',
    'send_attachment_base64',
  ]);
  const transfer = calls[0]?.[1].transfer;
  expect(calls[1]?.[1]).toEqual({ transfer, total: PIECE + 1, bytes: 'Bw==' });
  expect(calls[2]?.[1]).toEqual({ request: { transfer, headers: {} } });
});

test('reads media on Android in pieces and releases it', async () => {
  vi.stubGlobal('window', {});
  osType.mockReturnValue('android');
  const file = new Uint8Array(PIECE + 2).fill(1);
  file.set([8, 9], PIECE);
  invoke.mockImplementation((command: string, args: { offset: number; length: number }) => {
    if (command === 'fetch_media_held') return Promise.resolve(file.length);
    if (command === 'transfer_read')
      return Promise.resolve(file.slice(args.offset, args.offset + args.length).buffer);
    return Promise.resolve(undefined);
  });

  const bytes = await invokeBytes('fetch_media', { source: 'mxc://example.org/video' });

  expect(bytes.length).toBe(file.length);
  expect([...bytes.subarray(PIECE - 1)]).toEqual([1, 8, 9]);
  expect(invoke.mock.calls.map(([command]) => command as string)).toEqual([
    'fetch_media_held',
    'transfer_read',
    'transfer_read',
    'transfer_drop',
  ]);
});
