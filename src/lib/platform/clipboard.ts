import { invoke, isTauri } from '@tauri-apps/api/core';
import { uint8ArrayToBase64 } from 'uint8array-extras';

import { electronBridge } from './electron.js';

/** Wayland drops clipboard writes from a window that no longer has focus. */
export class ClipboardFocusLost extends Error {}

export async function copyImage(png: Blob | Promise<Blob>): Promise<void> {
  if (isTauri()) {
    const { type } = await import('@tauri-apps/plugin-os');
    if (type() === 'android') {
      const bytes = new Uint8Array(await (await png).arrayBuffer());
      await invoke('copy_image_to_clipboard', { image: uint8ArrayToBase64(bytes) });
      return;
    }
  }
  const write = navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
  if (!electronBridge()?.wayland) return write;
  const focus = { lost: false };
  const blur = (): void => {
    focus.lost = true;
  };
  window.addEventListener('blur', blur);
  try {
    await write;
  } finally {
    window.removeEventListener('blur', blur);
  }
  if (focus.lost) throw new ClipboardFocusLost('Sable lost focus before the image was copied');
}

export async function copyText(text: string): Promise<void> {
  if (isTauri()) {
    const { writeText } = await import('@tauri-apps/plugin-clipboard-manager');
    await writeText(text);
    return;
  }
  await navigator.clipboard.writeText(text);
}
