import { expect, test } from 'vitest';

import { encodeWav } from './wav';

function source(channels: number[][], sampleRate = 8000) {
  return {
    sampleRate,
    numberOfChannels: channels.length,
    length: channels[0]?.length ?? 0,
    getChannelData: (channel: number) => Float32Array.from(channels[channel] ?? []),
  };
}

test('writes a 16-bit PCM header describing the samples', () => {
  const wav = new DataView(
    encodeWav(
      source([
        [0, 0, 0],
        [0, 0, 0],
      ]),
      1
    )
  );
  const tag = (offset: number) => String.fromCharCode(...new Uint8Array(wav.buffer, offset, 4));

  expect([tag(0), tag(8), tag(12), tag(36)]).toEqual(['RIFF', 'WAVE', 'fmt ', 'data']);
  expect(wav.getUint16(20, true)).toBe(1);
  expect(wav.getUint16(22, true)).toBe(2);
  expect(wav.getUint32(24, true)).toBe(8000);
  expect(wav.getUint32(28, true)).toBe(8000 * 2 * 2);
  expect(wav.getUint16(34, true)).toBe(16);
  expect(wav.getUint32(40, true)).toBe(3 * 2 * 2);
  expect(wav.getUint32(4, true)).toBe(wav.byteLength - 8);
});

test('interleaves the channels frame by frame', () => {
  const wav = new DataView(
    encodeWav(
      source([
        [1, -1],
        [0.5, -0.5],
      ]),
      1
    )
  );

  expect([44, 46, 48, 50].map((offset) => wav.getInt16(offset, true))).toEqual([
    0x7fff, 0x3fff, -0x8000, -0x4000,
  ]);
});

test('bakes the gain in and clips what exceeds full scale', () => {
  const wav = new DataView(encodeWav(source([[0.25, 0.75, -0.75]]), 2));

  expect([44, 46, 48].map((offset) => wav.getInt16(offset, true))).toEqual([
    0x3fff, 0x7fff, -0x8000,
  ]);
});
