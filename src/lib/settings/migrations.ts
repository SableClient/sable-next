import { REPLACED_SETTINGS } from './definitions.js';

interface Migration {
  version: number;
  /** Keys it reads that no build writes any more. */
  retires: readonly string[];
  run: (stored: Record<string, unknown>) => Record<string, unknown>;
}

const LEGACY_FONT_SCALES: Record<string, number | undefined> = {
  smallest: 0.75,
  small: 0.9375,
  large: 1.125,
  largest: 1.25,
  huge: 1.5,
};

const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    retires: ['fontScale'],
    run(stored) {
      if (stored.pageZoom !== undefined || typeof stored.fontScale !== 'string') return stored;
      const pageZoom = LEGACY_FONT_SCALES[stored.fontScale];
      return pageZoom === undefined ? stored : { ...stored, pageZoom };
    },
  },
  {
    version: 2,
    retires: ['desktopNotifications'],
    run(stored) {
      return stored.desktopNotifications === false
        ? { ...stored, systemNotifications: false }
        : stored;
    },
  },
  {
    version: 3,
    retires: ['personaLatching'],
    run(stored) {
      if (stored.personaLatching === undefined) return stored;
      const { personaLatching, ...rest } = stored;
      return { ...rest, personaKeepAfterShorthand: personaLatching !== 'off' };
    },
  },
  {
    version: 4,
    retires: ['hardwareVideoAcceleration'],
    run(stored) {
      if (stored.hardwareVideoAcceleration === undefined) return stored;
      const { hardwareVideoAcceleration, ...rest } = stored;
      return {
        ...rest,
        hardwareVideoEncode: hardwareVideoAcceleration,
        hardwareVideoDecode: hardwareVideoAcceleration,
      };
    },
  },
  {
    version: 5,
    retires: ['doubleTapReact'],
    run(stored) {
      const { doubleTapReact, ...rest } = stored;
      if (doubleTapReact === false) rest.doubleTapAction ??= 'none';
      if (rest.messageSwipeAction === 'members') rest.messageLongSwipeAction ??= 'none';
      return doubleTapReact === undefined && rest.messageSwipeAction !== 'members' ? stored : rest;
    },
  },
];

/** Fills an unset setting from the older one it replaced, which older builds keep syncing. */
export function fillReplacedSettings(stored: Record<string, unknown>): Record<string, unknown> {
  const filled: Record<string, unknown> = {};
  for (const [old, key] of Object.entries(REPLACED_SETTINGS)) {
    if (stored[key] !== undefined || stored[old] === undefined) continue;
    const value = old === 'hour24Clock' ? clockFromToggle(stored[old]) : stored[old];
    if (value !== undefined) filled[key] = value;
  }
  return Object.keys(filled).length === 0 ? stored : { ...stored, ...filled };
}

// The old toggle's off state followed the locale.
function clockFromToggle(value: unknown): string | undefined {
  return typeof value === 'boolean' ? (value ? '24' : 'system') : undefined;
}

export const SETTINGS_SCHEMA = Math.max(...MIGRATIONS.map((migration) => migration.version));

export function migrateSettings(
  stored: Record<string, unknown>,
  from: unknown
): Record<string, unknown> {
  const start = typeof from === 'number' && Number.isInteger(from) && from > 0 ? from : 0;
  let next = stored;
  for (const migration of MIGRATIONS) {
    if (migration.version > start) next = migration.run(next);
  }
  return fillReplacedSettings(next);
}

/** Keys older builds wrote that this one drops or only reads (`forceLegacyCalls`, via `sanitize`). */
export const RETIRED_SETTINGS: ReadonlySet<string> = new Set([
  ...MIGRATIONS.flatMap((migration) => migration.retires),
  'forceLegacyCalls',
  'renderRoomFonts',
  'searchBackup',
  'searchBackupLimit',
]);
