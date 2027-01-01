import { clamp } from '#lib/clamp.js';
import { readJson, readText, writeJson, writeText } from '#lib/platform/local-json.js';

const STORAGE_KEY = 'sable-call-volumes';
const OUTPUT_KEY = 'sable-call-output-volume';

export const MAX_PARTICIPANT_VOLUME = 2;

function parse(parsed: unknown): Record<string, number> {
  if (typeof parsed !== 'object' || parsed === null) return {};
  return Object.fromEntries(
    Object.entries(parsed as Record<string, unknown>).filter(
      (entry): entry is [string, number] =>
        typeof entry[1] === 'number' &&
        Number.isFinite(entry[1]) &&
        entry[1] >= 0 &&
        entry[1] <= MAX_PARTICIPANT_VOLUME
    )
  );
}

function loadOutput(): number {
  const raw = readText(OUTPUT_KEY);
  const stored = raw === null || raw.trim() === '' ? Number.NaN : Number(raw);
  return Number.isFinite(stored) && stored >= 0 && stored <= 1 ? stored : 1;
}

const volumes = $state<Record<string, number>>(readJson(STORAGE_KEY, parse, {}));
const output = $state({ volume: loadOutput() });

export function outputVolume(): number {
  return output.volume;
}

export function setOutputVolume(volume: number): void {
  output.volume = clamp(volume, 0, 1);
  writeText(OUTPUT_KEY, String(output.volume));
}

export function screenVolumeKey(userId: string): string {
  return `screen:${userId}`;
}

export function effectiveVolume(userId: string): number {
  return participantVolume(userId) * output.volume;
}

export function participantVolume(userId: string): number {
  return volumes[userId] ?? 1;
}

export function setParticipantVolume(userId: string, volume: number): void {
  volumes[userId] = clamp(volume, 0, MAX_PARTICIPANT_VOLUME);
  persist();
}

function persist(): void {
  writeJson(STORAGE_KEY, volumes, '[sable call] participant volumes not persisted');
}
