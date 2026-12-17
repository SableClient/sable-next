export type ProgressMode = 'normal' | 'error';

export interface TaskbarProgress {
  progress: number;
  mode: ProgressMode;
}

/** A negative progress clears the bar. */
export function parseTaskbarProgress(progress: unknown, mode: unknown): TaskbarProgress | null {
  if (typeof progress !== 'number' || !Number.isFinite(progress) || progress > 1) return null;
  if (mode !== 'normal' && mode !== 'error') return null;
  return { progress: progress < 0 ? -1 : progress, mode };
}
