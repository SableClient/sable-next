import { expect, test, vi } from 'vitest';

import {
  CUSTOM_CHIME_MAX_BYTES,
  CUSTOM_CHIME_MAX_SECONDS,
  CustomChimeError,
  readCustomChime,
} from './custom-chime';

const fileOf = (size: number) => new Blob([new Uint8Array(size)]);
const decoded = (duration: number) =>
  vi.fn<(bytes: ArrayBuffer) => Promise<{ duration: number }>>().mockResolvedValue({ duration });

test('accepts a short sound the device can decode', async () => {
  const bytes = await readCustomChime(fileOf(10), decoded(1.5));

  expect(bytes.byteLength).toBe(10);
});

test('accepts the largest allowed file and duration', async () => {
  await expect(
    readCustomChime(fileOf(CUSTOM_CHIME_MAX_BYTES), decoded(CUSTOM_CHIME_MAX_SECONDS))
  ).resolves.toBeInstanceOf(ArrayBuffer);
});

test('rejects a file over the size cap without decoding it', async () => {
  const decode = decoded(1);

  await expect(readCustomChime(fileOf(CUSTOM_CHIME_MAX_BYTES + 1), decode)).rejects.toMatchObject({
    problem: 'tooLarge',
  });
  expect(decode).not.toHaveBeenCalled();
});

test('rejects a sound over the duration cap', async () => {
  await expect(
    readCustomChime(fileOf(10), decoded(CUSTOM_CHIME_MAX_SECONDS + 0.1))
  ).rejects.toMatchObject({ problem: 'tooLong' });
});

test('rejects a file the device cannot decode', async () => {
  const decode = vi
    .fn<(bytes: ArrayBuffer) => Promise<{ duration: number }>>()
    .mockRejectedValue(new Error('EncodingError'));

  const rejection = await readCustomChime(fileOf(10), decode).catch((error: unknown) => error);

  expect(rejection).toBeInstanceOf(CustomChimeError);
  expect(rejection).toMatchObject({ problem: 'undecodable' });
});

test('keeps the stored bytes intact when the decoder detaches its copy', async () => {
  const decode = vi.fn((bytes: ArrayBuffer) => {
    structuredClone(bytes, { transfer: [bytes] });
    return Promise.resolve({ duration: 1 });
  });

  const bytes = await readCustomChime(fileOf(10), decode);

  expect(bytes.byteLength).toBe(10);
});
