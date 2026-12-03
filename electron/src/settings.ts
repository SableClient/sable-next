import type { WebContents } from 'electron';
import { readFileSync } from 'node:fs';
import * as v from 'valibot';

type WebRtcIpPolicy = Parameters<WebContents['setWebRTCIPHandlingPolicy']>[0];

const WEBRTC_IP_POLICIES: readonly WebRtcIpPolicy[] = [
  'default',
  'default_public_and_private_interfaces',
  'default_public_interface_only',
  'disable_non_proxied_udp',
];

const INPUT_MODES = ['auto', 'touch', 'mouse'] as const;

const DEFAULTS = {
  hardwareAcceleration: true,
  hardwareVideoEncode: process.platform !== 'linux' && process.platform !== 'freebsd',
  hardwareVideoDecode: true,
  smoothScrolling: true,
  webRtcIpPolicy: 'default',
  inputMode: 'auto',
  customTitleBar: process.platform === 'win32',
  launchAtLogin: false,
  startMinimized: false,
} as const;

const SettingsSchema = v.object({
  hardwareAcceleration: v.fallback(v.boolean(), DEFAULTS.hardwareAcceleration),
  hardwareVideoEncode: v.fallback(v.boolean(), DEFAULTS.hardwareVideoEncode),
  hardwareVideoDecode: v.fallback(v.boolean(), DEFAULTS.hardwareVideoDecode),
  smoothScrolling: v.fallback(v.boolean(), DEFAULTS.smoothScrolling),
  webRtcIpPolicy: v.fallback(v.picklist(WEBRTC_IP_POLICIES), DEFAULTS.webRtcIpPolicy),
  inputMode: v.fallback(v.picklist(INPUT_MODES), DEFAULTS.inputMode),
  customTitleBar: v.fallback(v.boolean(), DEFAULTS.customTitleBar),
  launchAtLogin: v.fallback(v.boolean(), DEFAULTS.launchAtLogin),
  startMinimized: v.fallback(v.boolean(), DEFAULTS.startMinimized),
});

export type Settings = v.InferOutput<typeof SettingsSchema>;

const parseSettings = v.parser(v.fallback(SettingsSchema, () => ({ ...DEFAULTS })));

export function sanitize(value: unknown): Settings {
  if (value && typeof value === 'object' && 'hardwareVideoAcceleration' in value) {
    const { hardwareVideoAcceleration: legacy, ...rest } = value;
    return parseSettings({ hardwareVideoEncode: legacy, hardwareVideoDecode: legacy, ...rest });
  }
  return parseSettings(value);
}

export function readSettings(path: string): Settings {
  try {
    return sanitize(JSON.parse(readFileSync(path, 'utf8')));
  } catch {
    return DEFAULTS;
  }
}

const BLINK_INPUT_TYPES = {
  touch: { pointer: 2, hover: 1 },
  mouse: { pointer: 4, hover: 2 },
} as const;

export function inputModeBlinkSettings(mode: Settings['inputMode']): string | null {
  if (mode === 'auto') return null;
  const { pointer, hover } = BLINK_INPUT_TYPES[mode];
  return `primaryPointerType=${pointer},availablePointerTypes=${pointer},primaryHoverType=${hover},availableHoverTypes=${hover}`;
}
