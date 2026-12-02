import { createHash, createPublicKey, verify } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';
import { net } from 'electron';
import { extract } from 'tar';

import { stagePayload, type PayloadManifest } from './payload-store';

export function verifyManifest(text: string, publicKey: string): PayloadManifest {
  const { payload, signature } = JSON.parse(text) as { payload?: unknown; signature?: unknown };
  if (typeof payload !== 'string' || typeof signature !== 'string') {
    throw new Error('Malformed payload manifest');
  }
  const signed = verify(
    null,
    Buffer.from(payload),
    createPublicKey(publicKey),
    Buffer.from(signature, 'base64')
  );
  if (!signed) throw new Error('Payload manifest signature is invalid');
  return JSON.parse(payload) as PayloadManifest;
}

export async function downloadPayload(
  manifest: PayloadManifest,
  root: string,
  onProgress: (percent: number) => void
): Promise<void> {
  const { version } = manifest;
  const archive = join(root, `${version}.download`);
  const staging = join(root, `${version}.extracting`);
  await mkdir(root, { recursive: true });

  const response = await net.fetch(manifest.url);
  if (!response.ok || !response.body) {
    throw new Error(`Payload download failed: ${String(response.status)}`);
  }
  const hash = createHash('sha512');
  let received = 0;
  let reported = -1;
  const measure = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      hash.update(chunk);
      received += chunk.length;
      const percent = Math.min(100, Math.floor((received * 100) / manifest.size));
      if (percent !== reported) onProgress((reported = percent));
      done(null, chunk);
    },
  });
  try {
    await pipeline(
      Readable.fromWeb(response.body as ReadableStream),
      measure,
      createWriteStream(archive)
    );
    if (received !== manifest.size || hash.digest('base64') !== manifest.sha512) {
      throw new Error('Payload checksum mismatch');
    }
    await rm(staging, { recursive: true, force: true });
    await mkdir(staging);
    await extract({ file: archive, cwd: staging, strict: true });
    await writeFile(join(staging, 'payload.json'), JSON.stringify(manifest));
    const target = join(root, version);
    await rm(target, { recursive: true, force: true });
    await rename(staging, target);
  } finally {
    await rm(archive, { force: true });
    await rm(staging, { recursive: true, force: true });
  }
  stagePayload(root, version);
}
