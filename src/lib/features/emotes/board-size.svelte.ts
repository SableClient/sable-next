import { readJson, writeJson } from '#lib/platform/local-json.js';

export interface BoardSize {
  width: number;
  height: number;
}

const storageKey = 'sable.composer.boardSize';

const state = $state<{ size: BoardSize | null }>({ size: load() });

function load(): BoardSize | null {
  return readJson(storageKey, parse, null);
}

function parse(value: unknown): BoardSize | null {
  if (typeof value !== 'object' || value === null) return null;
  const { width, height } = value as Record<string, unknown>;
  if (typeof width !== 'number' || typeof height !== 'number') return null;
  return Number.isFinite(width) && Number.isFinite(height) ? { width, height } : null;
}

export function readBoardSize(): BoardSize | null {
  return state.size;
}

export function writeBoardSize(size: BoardSize): void {
  state.size = size;
  writeJson(storageKey, size, '[sable board] size not persisted');
}
