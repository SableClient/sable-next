import { Gunzip, gzipSync, strFromU8, strToU8 } from 'fflate';
import { base64ToUint8Array, concatUint8Arrays, uint8ArrayToBase64 } from 'uint8array-extras';

import { MAX_THEME_FILE_BYTES } from './theme-file.js';

const encoded = new Map<string, string>();

export function compressCss(css: string): string {
  let value = encoded.get(css);
  if (value === undefined) {
    value = uint8ArrayToBase64(gzipSync(strToU8(css), { mtime: 0 }));
    if (encoded.size >= 64) encoded.clear();
    encoded.set(css, value);
  }
  return value;
}

export function decompressCss(value: string): string | null {
  try {
    const chunks: Uint8Array[] = [];
    let total = 0;
    const gunzip = new Gunzip((chunk) => {
      total += chunk.length;
      if (total > MAX_THEME_FILE_BYTES) {
        throw new Error('theme too large once inflated');
      }
      chunks.push(chunk);
    });
    gunzip.push(base64ToUint8Array(value), true);
    return strFromU8(concatUint8Arrays(chunks));
  } catch {
    return null;
  }
}
