import type { DesktopCapturerSource, Streams } from 'electron';
import { release } from 'node:os';

export function screenShareStreams(
  source: Pick<DesktopCapturerSource, 'id' | 'name'>,
  audioRequested: boolean,
  platform: NodeJS.Platform = process.platform,
  osRelease: string = release()
): Streams {
  const streams: Streams = { video: source };
  if (audioRequested && platform === 'win32') {
    // @ts-expect-error Electron supports loopbackWithoutChrome but does not type it.
    streams.audio =
      Number(osRelease.split('.').pop()) >= 20348 ? 'loopbackWithoutChrome' : 'loopback';
    console.info('[sable screen share] Windows audio', osRelease, streams.audio);
  }
  return streams;
}
