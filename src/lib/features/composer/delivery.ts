import type { SendAttachmentOptions, SendGalleryOptions } from '#lib/core/media.svelte.js';
import { isRecord } from '#lib/guards.js';
import { previewKind, type StagedFile } from '#lib/composer/composer-files.js';

import type { ComposerMessage } from '#lib/editor/serialize.js';
import { outgoingFile } from './outgoing-file';

interface Delivery {
  message: ComposerMessage;
  files: readonly StagedFile[];
  asCaption: boolean;
  sendsEmptyMessage: boolean;
  sendAttachment: (file: File, options: SendAttachmentOptions) => Promise<void>;
  sendGallery: ((files: readonly File[], options: SendGalleryOptions) => Promise<void>) | undefined;
  sendMessage: (message: ComposerMessage) => Promise<unknown>;
  onUnsent: (files: StagedFile[]) => void;
}

export async function deliver({
  message,
  files,
  asCaption,
  sendsEmptyMessage,
  sendAttachment,
  sendGallery,
  sendMessage,
  onUnsent,
}: Delivery): Promise<unknown> {
  if (sendGallery && files.length > 1 && files.every((item) => previewKind(item.file) !== null)) {
    await sendGallery(await Promise.all(files.map(outgoingFile)), {
      caption: message.body || null,
      formattedCaption: message.formatted,
      mentions: message.mentions,
      spoilers: files.map((item) => item.spoiler),
      alts: files.map((item) => item.alt),
      gifs: files.map((item) => item.gif),
    });
    onUnsent([]);
    return undefined;
  }

  const captioned = asCaption && files.length === 1 && message.body !== '';
  for (const [index, item] of files.entries()) {
    await sendAttachment(await outgoingFile(item), {
      ...(captioned && {
        caption: message.body,
        formattedCaption: message.formatted,
        mentions: message.mentions,
      }),
      spoiler: item.spoiler,
      alt: item.alt,
      gif: item.gif,
    });
    onUnsent(files.slice(index + 1));
  }

  if (captioned || (message.body === '' && !sendsEmptyMessage)) return undefined;
  return sendMessage(message);
}

export function gifSearchQuery(sent: unknown): string | null {
  return isRecord(sent) && sent.kind === 'gifSearch' && typeof sent.query === 'string'
    ? sent.query
    : null;
}
