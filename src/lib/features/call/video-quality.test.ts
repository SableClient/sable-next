import { afterEach, describe, expect, it, vi } from 'vitest';

import { nativeVideoEncoding, screenCaptureOptions } from './video-quality.js';

async function resolveWith(hardware: string[], codec: 'auto' | 'vp8' | 'av1', encrypted = false) {
  vi.resetModules();
  vi.stubGlobal('navigator', {
    mediaCapabilities: {
      encodingInfo: ({ video }: { video: { contentType: string } }) => {
        const codecName = video.contentType.replace('video/', '').toLowerCase();
        const powerEfficient = hardware.includes(codecName);
        return Promise.resolve({ supported: true, powerEfficient, smooth: true });
      },
    },
  });
  const { resolveVideoCodec } = await import('./video-quality.js');
  return resolveVideoCodec(codec, encrypted);
}

describe('screenCaptureOptions', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps the display aspect ratio when only the framerate is set', () => {
    vi.stubGlobal('screen', { width: 1920, height: 1200 });
    vi.stubGlobal('devicePixelRatio', 1);
    expect(screenCaptureOptions('auto', '30').resolution).toEqual({
      width: 1728,
      height: 1080,
      frameRate: 30,
    });
  });

  it('passes an explicit size with the framerate', () => {
    expect(screenCaptureOptions('720', '60')).toEqual({
      contentHint: 'motion',
      resolution: { width: 1280, height: 720, frameRate: 60 },
    });
  });

  it('only hints at motion when both are automatic', () => {
    expect(screenCaptureOptions('auto', 'auto')).toEqual({ contentHint: 'motion' });
  });
});

describe('resolveVideoCodec', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('picks the first hardware encoder for auto', async () => {
    expect(await resolveWith(['vp8', 'av1', 'vp9'], 'auto')).toBe('vp9');
  });

  it('falls back to h264 when auto finds no hardware encoder', async () => {
    expect(await resolveWith(['vp8'], 'auto')).toBe('h264');
  });

  it('keeps an explicit codec', async () => {
    expect(await resolveWith(['h264'], 'vp8')).toBe('vp8');
    expect(await resolveWith([], 'av1')).toBe('av1');
  });

  it('skips AV1 for encrypted media', async () => {
    expect(await resolveWith(['av1'], 'auto', true)).toBe('h264');
    expect(await resolveWith(['av1'], 'av1', true)).toBe('h264');
  });
});

describe('nativeVideoEncoding', () => {
  it('leaves automatic choices to the native SDK', () => {
    expect(nativeVideoEncoding('camera', 'auto', 'auto', 'auto', true, false)).toEqual({
      simulcast: true,
    });
  });

  it('passes the camera size, bitrate and codec', () => {
    expect(nativeVideoEncoding('camera', '720', '2000', 'vp9', false, false)).toEqual({
      width: 1280,
      height: 720,
      maxBitrate: 2_000_000,
      codec: 'vp9',
      simulcast: false,
    });
  });

  it('gives a screen frame rate the same default bitrate as desktop', () => {
    expect(nativeVideoEncoding('screen', '1080', 'auto', 'h264', true, false, '60')).toEqual({
      width: 1920,
      height: 1080,
      frameRate: 60,
      maxBitrate: 8_000_000,
      codec: 'h264',
      simulcast: true,
    });
  });

  it('skips AV1 for encrypted media', () => {
    expect(nativeVideoEncoding('camera', 'auto', 'auto', 'av1', true, true).codec).toBe('h264');
  });
});
