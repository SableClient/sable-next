import {
  saveImageToPhotos,
  saveVideoToPhotos,
  shareFile,
  type SaveOutcome,
} from '#lib/platform/files.js';
import { ClipboardFocusLost, copyImage } from '#lib/platform/clipboard.js';
import { isAndroid, isNativeMobile } from '#lib/platform/os.js';
import { downloadUrl } from '#lib/ui/download.js';
import { whenSlow } from '#lib/ui/slow-feedback.js';
import { toasts } from '#lib/ui/toasts.svelte.js';

import type { MediaItem } from './media-viewer-types';

interface MediaTarget {
  url: string | null;
  item: MediaItem | undefined;
  fileName: string;
}

interface MediaActionMessages {
  copying: string;
  copied: string;
  copyFailed: string;
  copyInterrupted: string;
  saved: string;
  saveFailed: string;
}

export class MediaViewerActions {
  constructor(
    private readonly target: () => MediaTarget,
    private readonly messages: () => MediaActionMessages
  ) {}

  get savesToPhotos(): boolean {
    const { item } = this.target();
    return (
      isNativeMobile() &&
      !isAndroid() &&
      (item?.kind === 'image' || item?.kind === 'sticker' || item?.kind === 'video')
    );
  }

  async save(): Promise<void> {
    if (this.savesToPhotos) await this.saveToPhotos();
    else await this.download();
  }

  async share(anchor: HTMLElement, nativeShare: boolean): Promise<void> {
    const { url, item, fileName } = this.target();
    if (!url || !item) return;
    const name = fileName || 'image';
    if (nativeShare) {
      await shareFile(url, name, item.mime ?? undefined, anchor.getBoundingClientRect());
      return;
    }
    try {
      const blob = await (await fetch(url)).blob();
      const file = new File([blob], name, {
        type: blob.type || item.mime || 'application/octet-stream',
      });
      if ('canShare' in navigator && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: name });
        return;
      }
      await navigator.share({ title: name, text: name });
    } catch (error) {
      console.debug('[sable viewer] share dismissed', error);
    }
  }

  async copyImage(): Promise<void> {
    const { url } = this.target();
    if (!url) return;
    let progress: number | undefined;
    const settled = whenSlow(() => {
      progress = toasts.pending(this.messages().copying);
    });
    try {
      const png = this.#pngBlob(await (await fetch(url)).blob());
      await copyImage(png);
      toasts.info(this.messages().copied);
    } catch (error) {
      console.debug('[sable viewer] copy failed', error);
      toasts.error(
        error instanceof ClipboardFocusLost
          ? this.messages().copyInterrupted
          : this.messages().copyFailed
      );
    } finally {
      settled();
      if (progress !== undefined) toasts.dismiss(progress);
    }
  }

  async download(): Promise<void> {
    const { url, item, fileName } = this.target();
    if (!url || !item) return;
    await downloadUrl(url, fileName || 'image');
  }

  async saveToPhotos(): Promise<void> {
    const { url, item, fileName } = this.target();
    if (!url || !item) return;
    this.#reportSave(
      item.kind === 'video'
        ? await saveVideoToPhotos(url, fileName || 'video', item.mime ?? undefined)
        : await saveImageToPhotos(url, fileName || 'image', item.mime ?? undefined)
    );
  }

  async #pngBlob(blob: Blob): Promise<Blob> {
    if (blob.type === 'image/png') return blob;
    const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
    bitmap.close();
    return new Promise((resolve, reject) => {
      canvas.toBlob((png) => {
        if (png) resolve(png);
        else reject(new Error('encode failed'));
      }, 'image/png');
    });
  }

  #reportSave(outcome: SaveOutcome): void {
    if (outcome === 'saved') toasts.info(this.messages().saved);
    if (outcome === 'failed') toasts.error(this.messages().saveFailed);
  }
}
