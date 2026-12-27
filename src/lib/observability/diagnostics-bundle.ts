import type { DiagnosticsSystemInfo } from '#lib/platform/diagnostics.js';

import type { DebugLogEntry } from './debug-log.svelte.js';
import { sanitizePayload, scrubMatrixIds } from './scrubbers.js';

export function buildCallDiagnostics(snapshot: unknown): string {
  return JSON.stringify(sanitizePayload(snapshot), null, 2);
}

export function exportableEntries(entries: readonly DebugLogEntry[]) {
  return entries.map((entry) => ({
    ...entry,
    timestamp: new Date(entry.timestamp).toISOString(),
    namespace: scrubMatrixIds(entry.namespace),
    message: scrubMatrixIds(entry.message),
    ...(entry.data === undefined ? {} : { data: sanitizePayload(entry.data) }),
  }));
}

export function buildDiagnosticsBundle(
  entries: readonly DebugLogEntry[],
  systemInfo: DiagnosticsSystemInfo
): string {
  const redactedInfo: DiagnosticsSystemInfo = {
    appVersion: scrubMatrixIds(systemInfo.appVersion),
    platform: scrubMatrixIds(systemInfo.platform),
    osVersion: scrubMatrixIds(systemInfo.osVersion),
    userAgent: scrubMatrixIds(systemInfo.userAgent),
  };

  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      systemInfo: redactedInfo,
      logsCount: entries.length,
      logs: exportableEntries(entries),
    },
    null,
    2
  );
}
