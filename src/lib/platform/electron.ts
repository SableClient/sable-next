import type { InputMode, WebRtcIpPolicy } from '#lib/settings/definitions.js';
import type {
  PickedFile,
  PickFilesRequest,
  SaveFileRequest,
  ThemeFileSnapshot,
} from './file-dialog-types';
import type { ScreenAudioChoice } from './screen-audio-stream';
import type { ScreenAudioListing } from './screen-audio-types';
import type { DesktopWindowSettings, DesktopWindowState } from './window-decorations';
import type { DesktopCallShortcut, DesktopCallShortcutEvent } from './call-shortcut-types';
import type {
  DesktopNotificationEvent,
  DesktopNotificationRequest,
  ShownDesktopNotification,
} from './desktop-notification-types';
import type { NativeTimeFormat } from './time-format-types';
import type { ShellMenuEntry } from './shell-action-types';

export interface ElectronSettings {
  hardwareAcceleration: boolean;
  hardwareVideoEncode: boolean;
  hardwareVideoDecode: boolean;
  smoothScrolling: boolean;
  webRtcIpPolicy: WebRtcIpPolicy;
  inputMode: InputMode;
  launchAtLogin: boolean;
  startMinimized: boolean;
}

export interface ScreenShareCandidate {
  id: string;
  name: string;
  thumbnail: string;
}

export interface ElectronBridge {
  platform: string;
  systemVersion?: string;
  screenAudioAvailable: boolean;
  autostartAvailable: boolean;
  wayland: boolean;
  setCallShortcuts(bindings: DesktopCallShortcut[]): Promise<void>;
  onCallShortcut(callback: (event: DesktopCallShortcutEvent) => void): () => void;
  showNotification(request: DesktopNotificationRequest): Promise<ShownDesktopNotification>;
  closeNotification(id: number): void;
  notificationsInhibited(): Promise<boolean>;
  setNotificationSound(wav: ArrayBuffer | null): Promise<void>;
  onNotificationEvent(callback: (event: DesktopNotificationEvent) => void): () => void;
  setBadge(count: number, overlay: string | null): Promise<void>;
  setTaskbarProgress(progress: number, mode: 'normal' | 'error'): void;
  keepDisplayAwake(on: boolean): void;
  onCaptureApps(callback: (running: boolean) => void): () => void;
  setShellMenu(entries: ShellMenuEntry[]): Promise<void>;
  requestAttention(): void;
  clearWebCaches(): Promise<void>;
  dataDir(): Promise<string | null>;
  systemTimeFormat(): Promise<NativeTimeFormat>;
  onSystemTimeFormatChanged(callback: () => void): () => void;
  applyWindowSettings(settings: DesktopWindowSettings): Promise<DesktopWindowState | null>;
  minimizeWindow(): void;
  showWindow(): void;
  toggleMaximizeWindow(): void;
  closeWindow(): void;
  isWindowMaximized(): Promise<boolean>;
  onWindowMaximized(callback: (maximized: boolean) => void): () => void;
  onWindowHiddenToTray(callback: () => void): () => void;
  applySettings(settings: ElectronSettings): void;
  setTelemetryConsent(enabled: boolean): void;
  takeDeepLinks(): Promise<string[]>;
  openAuthInSystemBrowser(url: string): Promise<void>;
  startAuthLoopback(): Promise<string>;
  closeAuthLoopback(): Promise<void>;
  onDeepLinks(callback: (urls: string[]) => void): () => void;
  screenAudioApps(): Promise<ScreenAudioListing>;
  startScreenAudio(selection: Exclude<ScreenAudioChoice, { kind: 'none' }>): Promise<string>;
  startScreenAudioStream(selection: Exclude<ScreenAudioChoice, { kind: 'none' }>): Promise<void>;
  onScreenAudioFrames(callback: (data: ArrayBuffer) => void): () => void;
  stopScreenAudio(): Promise<void>;
  unmuteScreenAudio(): Promise<void>;
  pickFiles(request: PickFilesRequest): Promise<PickedFile[] | null>;
  pickThemeFiles(): Promise<ThemeFileSnapshot[]>;
  readThemeFile(path: string, since: number | null): Promise<ThemeFileSnapshot | null>;
  saveFile(request: SaveFileRequest): Promise<{ path: string } | null>;
  shareFile(request: PickedFile): Promise<void>;
  openAppLink(url: string): Promise<void>;
  checkForUpdate(): Promise<{ version: string; notes: string | undefined } | null>;
  latestVersion(): Promise<string | null>;
  downloadUpdate(onProgress: (percent: number) => void): Promise<void>;
  installUpdate(): Promise<void>;
  onScreenSharePick(pick: (sources: ScreenShareCandidate[]) => Promise<string | null>): () => void;
}

export function electronBridge(): ElectronBridge | undefined {
  return (globalThis as { sableElectron?: ElectronBridge }).sableElectron;
}

export function isElectron(): boolean {
  return electronBridge() !== undefined;
}
