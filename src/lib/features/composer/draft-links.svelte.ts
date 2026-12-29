import type { Node as ProseMirrorNode } from 'prosemirror-model';

import { serializeComposer, serializePlain } from '#lib/editor/serialize.js';
import { outgoingPreviewableLinks } from '#lib/features/room/media/link-preview.js';

const SETTLE_MS = 300;

export function serializeDraft(
  doc: ProseMirrorNode | undefined,
  rich: boolean,
  convertLinks: boolean
) {
  if (!doc) {
    return {
      body: '',
      formatted: null,
      mentions: { user_ids: [], room: false },
      imageSourcePacks: [],
    };
  }
  return rich ? serializeComposer(doc, convertLinks) : serializePlain(doc, convertLinks);
}

export class DraftLinks {
  urls = $state.raw<string[]>([]);
  convertible = $state(false);
  convert = $state(true);
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly serialize: (convert: boolean) => ReturnType<typeof serializeDraft>
  ) {}

  schedule(): void {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      const { body, formatted } = this.serialize(this.convert);
      this.urls = outgoingPreviewableLinks(formatted, body);
      this.convertible = this.serialize(true).formatted !== this.serialize(false).formatted;
      if (!this.convertible) this.convert = true;
    }, SETTLE_MS);
  }

  reset(): void {
    this.urls = [];
    this.convertible = false;
    this.convert = true;
  }

  dispose(): void {
    clearTimeout(this.#timer);
  }
}
