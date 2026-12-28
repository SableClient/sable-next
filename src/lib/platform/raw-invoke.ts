import { invoke } from '@tauri-apps/api/core';
import { type as osType } from '@tauri-apps/plugin-os';
import { uint8ArrayToBase64 } from 'uint8array-extras';

/** Android copies every message through the Java heap, which can be as small as 128 MB. */
const PIECE_BYTES = 4 * 1024 * 1024;

function onAndroid(): boolean {
  return typeof window !== 'undefined' && osType() === 'android';
}

export async function rawInvoke<T>(
  command: string,
  bytes: Uint8Array<ArrayBuffer>,
  headers: Record<string, string>
): Promise<T> {
  const encoded = Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [name, encodeURIComponent(value)])
  );
  if (
    onAndroid() &&
    (command === 'send_attachment' ||
      command === 'send_gallery' ||
      command === 'upload_media' ||
      command === 'rtc_data')
  ) {
    const body =
      bytes.length > PIECE_BYTES
        ? { transfer: await sendPieces(bytes) }
        : { bytes: uint8ArrayToBase64(bytes) };
    return invoke<T>(`${command}_base64`, { request: { ...body, headers: encoded } });
  }
  return invoke<T>(command, bytes, { headers: encoded });
}

async function sendPieces(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const transfer = crypto.randomUUID();
  try {
    for (let offset = 0; offset < bytes.length; offset += PIECE_BYTES) {
      await invoke('transfer_write', {
        transfer,
        total: bytes.length,
        bytes: uint8ArrayToBase64(bytes.subarray(offset, offset + PIECE_BYTES)),
      });
    }
  } catch (error) {
    await invoke('transfer_drop', { transfer });
    throw error;
  }
  return transfer;
}

export async function invokeBytes(
  command: 'fetch_media' | 'share_inbox_read',
  args: Record<string, unknown>
): Promise<Uint8Array<ArrayBuffer>> {
  if (!onAndroid()) return new Uint8Array(await invoke<ArrayBuffer>(command, args));

  const transfer = crypto.randomUUID();
  try {
    const bytes = new Uint8Array(await invoke<number>(`${command}_held`, { ...args, transfer }));
    for (let offset = 0; offset < bytes.length; offset += PIECE_BYTES) {
      const piece = await invoke<ArrayBuffer>('transfer_read', {
        transfer,
        offset,
        length: PIECE_BYTES,
      });
      bytes.set(new Uint8Array(piece), offset);
    }
    return bytes;
  } finally {
    await invoke('transfer_drop', { transfer });
  }
}
