import { streamerMode } from './streamer-mode.svelte.js';

const MASK = '••••••••';
const MATRIX_SIGILS = '@#!$+';

export function redact(value: string): string {
  if (value === '' || !streamerMode.hidesPersonalInfo) return value;
  return MATRIX_SIGILS.includes(value.charAt(0)) ? `${value.charAt(0)}${MASK}` : MASK;
}
