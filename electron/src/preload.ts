import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type {
  PickedFile,
  PickFilesRequest,
  SaveFileRequest,
  ThemeFileSnapshot,
} from '../../src/lib/platform/file-dialog-types';
import type { ScreenAudioListing } from '../../src/lib/platform/screen-audio-types';
import type {
  DesktopCallShortcut,
  DesktopCallShortcutEvent,
} from '../../src/lib/platform/call-shortcut-types';
import type {
  DesktopNotificationEvent,
  DesktopNotificationRequest,
  ShownDesktopNotification,
} from '../../src/lib/platform/desktop-notification-types';

interface ScreenShareCandidate {
  id: string;
  name: string;
  thumbnail: string;
}

type ScreenSharePick = (sources: ScreenShareCandidate[]) => Promise<string | null>;

let screenSharePick: ScreenSharePick | null = null;

contextBridge.exposeInMainWorld(
  '__SABLE_AUTO_UPDATE__',
  !process.argv.includes('--sable-disable-auto-update')
);

ipcRenderer.on('sable-pick-screen', (_event, request: number, sources: ScreenShareCandidate[]) => {
  const pick = screenSharePick ?? (() => Promise.resolve(null));
  void pick(sources)
    .catch(() => null)
    .then((id) => {
      ipcRenderer.send('sable-screen-picked', request, id);
    });
});

contextBridge.exposeInMainWorld('sableElectron', {
  setCallShortcuts: (bindings: DesktopCallShortcut[]) =>
    ipcRenderer.invoke('sable-call-shortcuts', bindings) as Promise<void>,
  onCallShortcut: (callback: (event: DesktopCallShortcutEvent) => void) => {
    const listener = (_event: IpcRendererEvent, value: DesktopCallShortcutEvent) => {
      callback(value);
    };
    ipcRenderer.on('sable-call-shortcut', listener);
    return () => {
      ipcRenderer.removeListener('sable-call-shortcut', listener);
    };
  },
  showNotification: (request: DesktopNotificationRequest) =>
    ipcRenderer.invoke('sable-notification-show', request) as Promise<ShownDesktopNotification>,
  closeNotification: (id: number) => {
    ipcRenderer.send('sable-notification-close', id);
  },
  notificationsInhibited: () =>
    ipcRenderer.invoke('sable-notification-inhibited') as Promise<boolean>,
  setNotificationSound: (wav: ArrayBuffer | null) =>
    ipcRenderer.invoke('sable-notification-sound', wav) as Promise<void>,
  onNotificationEvent: (callback: (event: DesktopNotificationEvent) => void) => {
    const listener = (_event: IpcRendererEvent, value: DesktopNotificationEvent) => {
      callback(value);
    };
    ipcRenderer.on('sable-notification-event', listener);
    return () => {
      ipcRenderer.removeListener('sable-notification-event', listener);
    };
  },
  platform: process.platform,
  systemVersion: process.getSystemVersion(),
  screenAudioAvailable: process.argv.includes('--sable-screen-audio'),
  autostartAvailable: process.argv.includes('--sable-autostart'),
  wayland: process.argv.includes('--sable-wayland'),
  setBadge: (count: number, overlay: string | null) =>
    ipcRenderer.invoke('sable-badge', count, overlay) as Promise<void>,
  setTaskbarProgress: (progress: number, mode: 'normal' | 'error') => {
    ipcRenderer.send('sable-taskbar-progress', progress, mode);
  },
  keepDisplayAwake: (on: boolean) => {
    ipcRenderer.send('sable-keep-display-awake', on);
  },
  onCaptureApps: (callback: (running: boolean) => void) => {
    const listener = (_event: IpcRendererEvent, running: boolean) => {
      callback(running);
    };
    ipcRenderer.on('sable-capture-apps', listener);
    ipcRenderer.send('sable-capture-apps-watch', true);
    return () => {
      ipcRenderer.removeListener('sable-capture-apps', listener);
      ipcRenderer.send('sable-capture-apps-watch', false);
    };
  },
  setShellMenu: (entries: unknown) =>
    ipcRenderer.invoke('sable-shell-menu', entries) as Promise<void>,
  requestAttention: () => {
    ipcRenderer.send('sable-request-attention');
  },
  clearWebCaches: () => ipcRenderer.invoke('sable-clear-web-caches') as Promise<void>,
  dataDir: () => ipcRenderer.invoke('sable-data-dir') as Promise<string | null>,
  systemTimeFormat: () => ipcRenderer.invoke('sable-system-time-format') as Promise<unknown>,
  onSystemTimeFormatChanged: (callback: () => void) => {
    const listener = () => {
      callback();
    };
    ipcRenderer.on('sable-system-time-format-changed', listener);
    return () => {
      ipcRenderer.removeListener('sable-system-time-format-changed', listener);
    };
  },
  applyWindowSettings: (settings: unknown) =>
    ipcRenderer.invoke('sable-apply-window-settings', settings) as Promise<{
      trayAvailable: boolean;
    } | null>,
  minimizeWindow: () => {
    ipcRenderer.send('sable-window-minimize');
  },
  showWindow: () => {
    ipcRenderer.send('sable-window-show');
  },
  toggleMaximizeWindow: () => {
    ipcRenderer.send('sable-window-toggle-maximize');
  },
  closeWindow: () => {
    ipcRenderer.send('sable-window-close');
  },
  isWindowMaximized: () => ipcRenderer.invoke('sable-window-is-maximized') as Promise<boolean>,
  onWindowHiddenToTray: (callback: () => void) => {
    const listener = () => {
      callback();
    };
    ipcRenderer.on('sable-window-hidden-to-tray', listener);
    return () => {
      ipcRenderer.removeListener('sable-window-hidden-to-tray', listener);
    };
  },
  onWindowMaximized: (callback: (maximized: boolean) => void) => {
    const listener = (_event: IpcRendererEvent, maximized: boolean) => {
      callback(maximized);
    };
    ipcRenderer.on('sable-window-maximized', listener);
    return () => {
      ipcRenderer.removeListener('sable-window-maximized', listener);
    };
  },
  applySettings: (settings: unknown) => {
    ipcRenderer.send('sable-apply-settings', settings);
  },
  setTelemetryConsent: (enabled: boolean) => {
    ipcRenderer.send('sable-telemetry-consent', enabled);
  },
  takeDeepLinks: () => ipcRenderer.invoke('sable-take-deep-links') as Promise<string[]>,
  openAuthInSystemBrowser: (url: string) =>
    ipcRenderer.invoke('sable-auth-external', url) as Promise<void>,
  startAuthLoopback: () => ipcRenderer.invoke('sable-auth-loopback-start') as Promise<string>,
  closeAuthLoopback: () => ipcRenderer.invoke('sable-auth-loopback-close') as Promise<void>,
  onDeepLinks: (callback: (urls: string[]) => void) => {
    const listener = (_event: IpcRendererEvent, urls: string[]) => {
      callback(urls);
    };
    ipcRenderer.on('sable-deep-links', listener);
    ipcRenderer.send('sable-deep-links-listening');
    return () => {
      ipcRenderer.removeListener('sable-deep-links', listener);
    };
  },
  screenAudioApps: () =>
    ipcRenderer.invoke('sable-screen-audio-apps') as Promise<ScreenAudioListing>,
  startScreenAudio: (selection: unknown) =>
    ipcRenderer.invoke('sable-screen-audio-start', selection) as Promise<string>,
  startScreenAudioStream: (selection: unknown) =>
    ipcRenderer.invoke('sable-screen-audio-stream-start', selection) as Promise<void>,
  onScreenAudioFrames: (callback: (data: ArrayBuffer) => void) => {
    const listener = (_event: IpcRendererEvent, data: Uint8Array) => {
      callback(new Uint8Array(data).buffer);
    };
    ipcRenderer.on('sable-screen-audio-frames', listener);
    return () => {
      ipcRenderer.removeListener('sable-screen-audio-frames', listener);
    };
  },
  stopScreenAudio: () => ipcRenderer.invoke('sable-screen-audio-stop') as Promise<void>,
  unmuteScreenAudio: () => ipcRenderer.invoke('sable-screen-audio-unmute') as Promise<void>,
  pickFiles: (request: PickFilesRequest) =>
    ipcRenderer.invoke('sable-pick-files', request) as Promise<PickedFile[] | null>,
  pickThemeFiles: () =>
    ipcRenderer.invoke('sable-pick-theme-files') as Promise<ThemeFileSnapshot[]>,
  readThemeFile: (path: string, since: number | null) =>
    ipcRenderer.invoke('sable-read-theme-file', path, since) as Promise<ThemeFileSnapshot | null>,
  saveFile: (request: SaveFileRequest) =>
    ipcRenderer.invoke('sable-save-file', request) as Promise<{ path: string } | null>,
  shareFile: (request: PickedFile) =>
    ipcRenderer.invoke('sable-share-file', request) as Promise<void>,
  openAppLink: (url: string) => ipcRenderer.invoke('sable-open-app-link', url) as Promise<void>,
  checkForUpdate: () =>
    ipcRenderer.invoke('sable-update-check') as Promise<{
      version: string;
      notes: string | undefined;
    } | null>,
  latestVersion: () => ipcRenderer.invoke('sable-update-latest-version') as Promise<string | null>,
  downloadUpdate: async (onProgress: (percent: number) => void) => {
    const listener = (_event: IpcRendererEvent, percent: number) => {
      onProgress(percent);
    };
    ipcRenderer.on('sable-update-progress', listener);
    try {
      await ipcRenderer.invoke('sable-update-download');
    } finally {
      ipcRenderer.removeListener('sable-update-progress', listener);
    }
  },
  installUpdate: () => ipcRenderer.invoke('sable-update-install') as Promise<void>,
  onScreenSharePick: (pick: ScreenSharePick) => {
    screenSharePick = pick;
    return () => {
      if (screenSharePick === pick) screenSharePick = null;
    };
  },
});

window.addEventListener('message', (event) => {
  if (event.source !== window || event.data !== 'sable-core-connect') return;
  if (event.ports.length !== 1) return;
  ipcRenderer.postMessage('sable-core-connect', null, [...event.ports]);
});

ipcRenderer.on('sable-core-exit', (_event, message: string) => {
  window.postMessage({ sableCoreExit: message }, window.location.origin);
});
