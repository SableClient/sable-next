import { expect, test } from 'vitest';

import { encodeWav } from './wav';

test('writes 16-bit PCM with the volume baked in', async () => {
  const buffer = new AudioBuffer({ sampleRate: 48_000, numberOfChannels: 2, length: 2 });
  buffer.copyToChannel(new Float32Array([0.5, -0.5]), 0);
  buffer.copyToChannel(new Float32Array([0.25, -1]), 1);

  const encoded = await encodeWav(buffer, 0.5);
  if (!encoded) throw new Error('nothing was encoded');
  const wav = new DataView(encoded);
  const tag = (offset: number) => String.fromCharCode(...new Uint8Array(encoded, offset, 4));

  expect([tag(0), tag(8), tag(12), tag(36)]).toEqual(['RIFF', 'WAVE', 'fmt ', 'data']);
  expect(wav.getUint16(20, true)).toBe(1);
  expect(wav.getUint16(22, true)).toBe(2);
  expect(wav.getUint32(24, true)).toBe(48_000);
  expect(wav.getUint16(34, true)).toBe(16);
  expect(wav.getUint32(4, true)).toBe(wav.byteLength - 8);
  expect(wav.getUint32(40, true)).toBe(8);
  expect([44, 46, 48, 50].map((offset) => wav.getInt16(offset, true))).toEqual([
    0x2000, 0x1000, -0x2000, -0x4000,
  ]);
});
