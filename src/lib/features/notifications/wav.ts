/** 16-bit PCM WAV, since libcanberra only decodes WAV and Ogg Vorbis. */
export async function encodeWav(buffer: AudioBuffer, volume: number): Promise<ArrayBuffer | null> {
  const context = new OfflineAudioContext(
    buffer.numberOfChannels,
    buffer.length,
    buffer.sampleRate
  );
  const source = new AudioBufferSourceNode(context, { buffer });
  source.connect(new GainNode(context, { gain: volume })).connect(context.destination);
  source.start();
  const scaled = await context.startRendering();

  const { AudioBufferSource, BufferTarget, Output, WavOutputFormat } = await import('mediabunny');
  const output = new Output({ format: new WavOutputFormat(), target: new BufferTarget() });
  const track = new AudioBufferSource({ codec: 'pcm-s16' });
  output.addAudioTrack(track);
  await output.start();
  await track.add(scaled);
  await output.finalize();
  return output.target.buffer;
}
