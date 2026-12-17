export const CUSTOM_CHIME_MAX_BYTES = 1_000_000;
export const CUSTOM_CHIME_MAX_SECONDS = 5;

export type CustomChimeProblem = 'tooLarge' | 'tooLong' | 'undecodable';

export class CustomChimeError extends Error {
  constructor(readonly problem: CustomChimeProblem) {
    super(`custom notification sound rejected: ${problem}`);
    this.name = 'CustomChimeError';
  }
}

export type DecodeChime = (bytes: ArrayBuffer) => Promise<{ duration: number }>;

const decodeWithOfflineContext: DecodeChime = (bytes) =>
  new OfflineAudioContext(1, 1, 44100).decodeAudioData(bytes);

export async function readCustomChime(
  file: Blob,
  decode: DecodeChime = decodeWithOfflineContext
): Promise<ArrayBuffer> {
  if (file.size > CUSTOM_CHIME_MAX_BYTES) throw new CustomChimeError('tooLarge');
  const bytes = await file.arrayBuffer();
  let duration: number;
  try {
    ({ duration } = await decode(bytes.slice(0)));
  } catch {
    throw new CustomChimeError('undecodable');
  }
  if (duration > CUSTOM_CHIME_MAX_SECONDS) throw new CustomChimeError('tooLong');
  return bytes;
}
