import { invoke } from '@tauri-apps/api/core';
import { uint8ArrayToBase64 } from 'uint8array-extras';

import { isAndroid } from './os.js';

export function rawInvoke<T>(
  command: string,
  bytes: Uint8Array<ArrayBuffer>,
  headers: Record<string, string>
): Promise<T> {
  const encoded = Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [name, encodeURIComponent(value)])
  );
  if (
    isAndroid() &&
    (command === 'send_attachment' ||
      command === 'send_gallery' ||
      command === 'upload_media' ||
      command === 'rtc_data')
  ) {
    return invoke<T>(`${command}_base64`, {
      request: { bytes: uint8ArrayToBase64(bytes), headers: encoded },
    });
  }
  return invoke<T>(command, bytes, { headers: encoded });
}
