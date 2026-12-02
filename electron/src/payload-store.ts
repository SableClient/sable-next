import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import gt from 'semver/functions/gt.js';

export interface PayloadManifest {
  version: string;
  platform: string;
  arch: string;
  shell: string;
  url: string;
  sha512: string;
  size: number;
}

export interface Payload {
  root: string;
  dir: string;
  version: string;
}

interface State {
  version?: string;
  confirmed?: boolean;
  launches?: number;
  rejected?: string[];
}

// Launches a payload gets to show its window and start its core before it is rolled back.
const MAX_UNCONFIRMED_LAUNCHES = 2;

const statePath = (root: string) => join(root, 'state.json');

function readState(root: string): State {
  try {
    return JSON.parse(readFileSync(statePath(root), 'utf8')) as State;
  } catch {
    return {};
  }
}

function writeState(root: string, state: State): void {
  mkdirSync(root, { recursive: true });
  writeFileSync(statePath(root), JSON.stringify(state));
}

export function payloadRoot(appData: string, identifier: string): string {
  return join(appData, `${identifier}.electron`, 'payloads');
}

export function readShellId(appPath: string): string {
  return readFileSync(join(appPath, 'dist', 'shell-id'), 'utf8').trim();
}

export function selectPayload(root: string, shell: string, packaged: string): Payload | undefined {
  const state = readState(root);
  const { version } = state;
  if (!version) return undefined;
  const dir = join(root, version);
  let manifest: PayloadManifest;
  try {
    manifest = JSON.parse(readFileSync(join(dir, 'payload.json'), 'utf8')) as PayloadManifest;
  } catch {
    return undefined;
  }
  if (manifest.version !== version || manifest.shell !== shell || !gt(version, packaged)) {
    return undefined;
  }
  if (!state.confirmed && (state.launches ?? 0) >= MAX_UNCONFIRMED_LAUNCHES) {
    rejectPayload(root);
    return undefined;
  }
  return { root, dir, version };
}

function bestEffort(action: () => void): void {
  try {
    action();
  } catch (error) {
    console.warn('[sable payload]', error);
  }
}

// Call only once the single instance lock is held, or deep links spend the rollback budget.
export function countPayloadLaunch(root: string, version: string): void {
  bestEffort(() => {
    const state = readState(root);
    if (state.version === version && !state.confirmed) {
      writeState(root, { ...state, launches: (state.launches ?? 0) + 1 });
    }
  });
}

export function stagePayload(root: string, version: string): void {
  writeState(root, { rejected: readState(root).rejected, version });
}

export function confirmPayload(root: string, version: string): void {
  bestEffort(() => {
    const state = readState(root);
    if (state.version === version && !state.confirmed) {
      writeState(root, { ...state, confirmed: true });
    }
  });
}

export function rejectPayload(root: string): void {
  const { version, rejected = [] } = readState(root);
  writeState(root, { rejected: version ? [...rejected, version] : rejected });
}

export function isRejected(root: string, version: string): boolean {
  return readState(root).rejected?.includes(version) ?? false;
}

export function stagedVersion(root: string): string | undefined {
  return readState(root).version;
}

export function removeStalePayloads(root: string, running: string | undefined): void {
  const keep = new Set(['state.json', running, readState(root).version]);
  let entries: string[];
  try {
    entries = readdirSync(root);
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!keep.has(entry))
      bestEffort(() => {
        rmSync(join(root, entry), { recursive: true, force: true });
      });
  }
}
