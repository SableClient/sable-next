// @vitest-environment happy-dom

import { afterEach, expect, test, vi } from 'vitest';

async function load(): Promise<typeof import('./participant-volumes.svelte')> {
  vi.resetModules();
  return import('./participant-volumes.svelte');
}

afterEach(() => {
  localStorage.clear();
});

test('keeps the level the reader picked, including silence', async () => {
  localStorage.setItem('sable-call-output-volume', '0');
  const volumes = await load();

  expect(volumes.outputVolume()).toBe(0);
});

test('lets a participant play louder than full volume', async () => {
  const volumes = await load();

  volumes.setParticipantVolume('@amy:example.org', 1.8);

  expect(volumes.effectiveVolume('@amy:example.org')).toBe(1.8);
});
