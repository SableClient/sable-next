const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const;
const BINARY_UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB'] as const;

function format(bytes: number, base: number, units: readonly string[]): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < base) return `${Math.round(bytes)} B`;

  let value = bytes;
  let unitIndex = 0;
  while (value >= base && unitIndex < units.length - 1) {
    value /= base;
    unitIndex += 1;
  }

  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unitIndex]}`;
}

export function formatByteSize(bytes: number): string {
  return format(bytes, 1000, UNITS);
}

export function formatBinarySize(bytes: number): string {
  return format(bytes, 1024, BINARY_UNITS);
}
