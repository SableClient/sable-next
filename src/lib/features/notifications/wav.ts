type PcmSource = Pick<AudioBuffer, 'sampleRate' | 'numberOfChannels' | 'length' | 'getChannelData'>;

const HEADER_BYTES = 44;
const BYTES_PER_SAMPLE = 2;

/** 16-bit PCM WAV, since libcanberra only decodes WAV and Ogg Vorbis. */
export function encodeWav(source: PcmSource, gain: number): ArrayBuffer {
  const { sampleRate, numberOfChannels: channels, length } = source;
  const dataBytes = length * channels * BYTES_PER_SAMPLE;
  const out = new DataView(new ArrayBuffer(HEADER_BYTES + dataBytes));
  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) out.setUint8(offset + i, value.charCodeAt(i));
  };
  text(0, 'RIFF');
  out.setUint32(4, 36 + dataBytes, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  out.setUint32(16, 16, true);
  out.setUint16(20, 1, true);
  out.setUint16(22, channels, true);
  out.setUint32(24, sampleRate, true);
  out.setUint32(28, sampleRate * channels * BYTES_PER_SAMPLE, true);
  out.setUint16(32, channels * BYTES_PER_SAMPLE, true);
  out.setUint16(34, 16, true);
  text(36, 'data');
  out.setUint32(40, dataBytes, true);

  const data = Array.from({ length: channels }, (_, channel) => source.getChannelData(channel));
  let offset = HEADER_BYTES;
  for (let frame = 0; frame < length; frame++) {
    for (const samples of data) {
      const level = Math.max(-1, Math.min(1, (samples[frame] ?? 0) * gain));
      out.setInt16(offset, level < 0 ? level * 0x8000 : level * 0x7fff, true);
      offset += BYTES_PER_SAMPLE;
    }
  }
  return out.buffer;
}
