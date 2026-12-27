import * as v from 'valibot';

import { isRecord } from '#lib/guards.js';
import { mimeExtension } from '#lib/ui/mime-extension.js';

import {
  ALL_USAGES,
  imageUsageContent,
  infoContent,
  MAX_SHORTCODE_LENGTH,
  normalizeShortcode,
  usageContent,
  type PackDraft,
  type PackImageDraft,
} from './pack-content.js';

export const MANIFEST_NAME = 'pack.json';
export const ARCHIVE_VERSION = 1;

const IMAGE_DIRECTORY = 'images';
const AVATAR_DIRECTORY = 'avatars';

const TextSchema = v.fallback(v.optional(v.pipe(v.string(), v.minLength(1))), undefined);
const NumberSchema = v.fallback(v.optional(v.pipe(v.number(), v.finite())), undefined);
const UsageSchema = v.fallback(
  v.optional(
    v.pipe(
      v.array(v.unknown()),
      v.transform((usage) => ALL_USAGES.filter((entry) => usage.includes(entry))),
      v.minLength(1)
    )
  ),
  undefined
);
const InfoSchema = v.fallback(
  v.optional(
    v.pipe(
      v.object({ w: NumberSchema, h: NumberSchema, mimetype: TextSchema, size: NumberSchema }),
      v.check((info) => Object.values<unknown>(info).some((entry) => entry !== undefined))
    )
  ),
  undefined
);
const ImageSchema = v.object({
  file: v.pipe(v.string(), v.minLength(1)),
  body: TextSchema,
  usage: UsageSchema,
  info: InfoSchema,
});
const PackSchema = v.object({
  pack: v.fallback(
    v.object({
      display_name: TextSchema,
      avatar_file: TextSchema,
      attribution: TextSchema,
      usage: UsageSchema,
    }),
    {}
  ),
  images: v.fallback(v.pipe(v.unknown(), v.transform(readImages)), {}),
});

export type ArchiveImage = v.InferOutput<typeof ImageSchema>;
export type ArchivePack = v.InferOutput<typeof PackSchema>;

export function extensionFor(mime: string | null): string {
  return mimeExtension(mime) ?? 'bin';
}

export function entryName(packIndex: number, shortcode: string, mime: string | null): string {
  return `${IMAGE_DIRECTORY}/${String(packIndex)}-${shortcode}.${extensionFor(mime)}`;
}

export function avatarEntryName(packIndex: number, mime: string | null): string {
  return `${AVATAR_DIRECTORY}/${String(packIndex)}.${extensionFor(mime)}`;
}

export function archivePack(
  draft: PackDraft,
  entryFor: (url: string) => string | undefined
): ArchivePack {
  const images: Record<string, ArchiveImage> = {};
  for (const image of draft.images) {
    const file = entryFor(image.url);
    if (file === undefined) continue;

    images[image.shortcode] = {
      file,
      body: image.body ?? undefined,
      usage: imageUsageContent(image.usage, draft.usage),
      info: infoContent(image.info),
    };
  }

  return {
    pack: {
      display_name: draft.name === '' ? undefined : draft.name,
      avatar_file: draft.avatar_url === null ? undefined : entryFor(draft.avatar_url),
      attribution: draft.attribution === '' ? undefined : draft.attribution,
      usage: usageContent(draft.usage),
    },
    images,
  };
}

export function manifestJson(packs: ArchivePack[]): string {
  return JSON.stringify({ version: ARCHIVE_VERSION, packs });
}

function readImages(value: unknown): Record<string, ArchiveImage> {
  const images: Record<string, ArchiveImage> = {};
  if (!isRecord(value)) return images;

  for (const [shortcode, entry] of Object.entries(value)) {
    const wanted = normalizeShortcode(shortcode);
    const image = v.safeParse(ImageSchema, entry);
    if (wanted === '' || wanted.length > MAX_SHORTCODE_LENGTH || !image.success) continue;

    images[wanted] = image.output;
  }

  return images;
}

export function parseManifest(text: string): ArchivePack[] {
  const parsed: unknown = JSON.parse(text);
  if (!isRecord(parsed)) throw new Error('The manifest is not an object');
  if (parsed.version !== ARCHIVE_VERSION) throw new Error('Unsupported archive version');
  if (!Array.isArray(parsed.packs)) throw new Error('The manifest lists no packs');

  return parsed.packs.filter(isRecord).map((pack) => v.parse(PackSchema, pack));
}

export function archiveImages(
  pack: ArchivePack,
  urlFor: (file: string) => string | undefined
): PackImageDraft[] {
  return Object.entries(pack.images).flatMap(([shortcode, image]) => {
    const url = urlFor(image.file);
    if (url === undefined) return [];

    return [
      {
        shortcode,
        url,
        body: image.body ?? null,
        usage: image.usage ?? pack.pack.usage ?? ALL_USAGES,
        info: {
          width: image.info?.w ?? null,
          height: image.info?.h ?? null,
          mimetype: image.info?.mimetype ?? null,
          size: image.info?.size ?? null,
        },
      },
    ];
  });
}
