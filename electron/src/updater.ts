import { createRequire } from 'node:module';
import { join } from 'node:path';
import { app, ipcMain, net, type WebFrameMain } from 'electron';
import { autoUpdater, type UpdateInfo } from 'electron-updater';
import gt from 'semver/functions/gt.js';

import { installMethod, payloadUpdatesSupported, updatesAllowed } from './install-method';
import { isRejected, readShellId, stagedVersion, type PayloadManifest } from './payload-store';
import { downloadPayload, verifyManifest } from './payload-update';
import { relaunchOptions } from './relaunch';

declare const __SABLE_APP_VERSION__: string;
declare const __SABLE_PAYLOAD_KEY__: string;

type IsAppFrame = (frame: WebFrameMain | null | undefined) => boolean;
type WatchFlatpakUpdates = (notify: () => void) => void;

const watchFlatpakUpdates: WatchFlatpakUpdates = (notify) => {
  const native = createRequire(join(__dirname, 'main.cjs'))(join(__dirname, 'sable_node.node')) as {
    watchFlatpakUpdates(notify: (commit: string) => void): void;
  };
  native.watchFlatpakUpdates(notify);
};

function notesOf({ releaseNotes }: UpdateInfo): string | undefined {
  if (typeof releaseNotes === 'string') return releaseNotes;
  return releaseNotes?.map((entry) => entry.note).join('\n') || undefined;
}

const FEEDS = {
  stable: 'https://git.sable.moe/SableClient/sable-next/releases/download/latest/',
  nightly: 'https://git.sable.moe/SableClient/sable-next/releases/download/nightly/',
};
const builtChannel = app.getVersion().includes('-nightly.') ? 'nightly' : 'stable';
const feedChannel = builtChannel === 'stable' ? 'latest' : 'nightly';

function supportsFullUpdate(): boolean {
  return (
    updatesAllowed() &&
    (process.platform === 'darwin' ||
      process.platform === 'win32' ||
      installMethod() === 'appimage')
  );
}

function supportsPayloadUpdate(): boolean {
  return payloadUpdatesSupported() && __SABLE_PAYLOAD_KEY__ !== '';
}

export function supportsAutoUpdate(): boolean {
  return supportsFullUpdate() || supportsPayloadUpdate();
}

export function registerUpdater(
  isAppFrame: IsAppFrame,
  payloads: string,
  watchFlatpak: WatchFlatpakUpdates = watchFlatpakUpdates
): void {
  const full = supportsFullUpdate();
  const payload = supportsPayloadUpdate();
  if (full) {
    autoUpdater.setFeedURL({
      provider: 'generic',
      url: FEEDS[builtChannel],
      channel: feedChannel,
      // Forgejo serves multipart byteranges too slowly.
      useMultipleRangeRequest: false,
    });
  }
  // Flathub and the nightly Flatpak repo publish after the release feed.
  let flatpakUpdate = installMethod() !== 'flatpak';
  // A distribution's repository publishes after the release feed too.
  const distribution = installMethod() === 'distribution';
  if (!flatpakUpdate && app.isPackaged) {
    watchFlatpak(() => {
      flatpakUpdate = true;
    });
  }
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;

  let pending: PayloadManifest | null = null;
  let payloadStaged = false;

  async function findPayload(): Promise<PayloadManifest | null> {
    const feed = `${FEEDS[builtChannel]}${feedChannel}-payload-${process.platform}-${process.arch}.json`;
    const response = await net.fetch(feed, { cache: 'no-store' });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`Payload feed request failed: ${String(response.status)}`);
    const manifest = verifyManifest(await response.text(), __SABLE_PAYLOAD_KEY__);
    const installable =
      manifest.platform === process.platform &&
      manifest.arch === process.arch &&
      manifest.shell === readShellId(app.getAppPath()) &&
      gt(manifest.version, __SABLE_APP_VERSION__) &&
      !isRejected(payloads, manifest.version);
    return installable ? manifest : null;
  }

  ipcMain.handle('sable-update-check', async (event) => {
    if (!isAppFrame(event.senderFrame)) return null;
    // A broken payload feed must not block installer updates.
    pending = payload
      ? await findPayload().catch((error: unknown) => {
          console.warn('[sable updates] payload check failed', error);
          return null;
        })
      : null;
    if (pending) return { version: pending.version, notes: undefined };
    if (!full) return null;
    const result = await autoUpdater.checkForUpdates();
    if (!result?.isUpdateAvailable || !gt(result.updateInfo.version, __SABLE_APP_VERSION__)) {
      return null;
    }
    return { version: result.updateInfo.version, notes: notesOf(result.updateInfo) };
  });

  ipcMain.handle('sable-update-latest-version', async (event) => {
    if (full || !app.isPackaged || !flatpakUpdate || distribution) return null;
    if (!isAppFrame(event.senderFrame)) return null;
    const feed = `${FEEDS[builtChannel]}${feedChannel}-linux.yml`;
    const response = await fetch(feed, { cache: 'no-store' });
    if (!response.ok) throw new Error(`Update feed request failed: ${String(response.status)}`);
    return /^version:\s*(\S+)$/m.exec(await response.text())?.[1] ?? null;
  });

  ipcMain.handle('sable-update-download', async (event) => {
    if (!isAppFrame(event.senderFrame) || (!pending && !full)) throw new Error('not the app');
    const { sender } = event;
    const onProgress = (percent: number) => {
      if (!sender.isDestroyed()) sender.send('sable-update-progress', percent);
    };
    if (pending) {
      if (stagedVersion(payloads) !== pending.version) {
        await downloadPayload(pending, payloads, onProgress);
      }
      payloadStaged = true;
      return;
    }
    const onUpdaterProgress = (progress: { percent: number }) => {
      onProgress(Math.round(progress.percent));
    };
    autoUpdater.on('download-progress', onUpdaterProgress);
    try {
      await autoUpdater.downloadUpdate();
    } finally {
      autoUpdater.off('download-progress', onUpdaterProgress);
    }
  });

  ipcMain.handle('sable-update-install', (event) => {
    if (!isAppFrame(event.senderFrame)) return;
    if (payloadStaged) {
      app.relaunch(relaunchOptions(process.argv, process.env.APPIMAGE));
      app.quit();
    } else if (full) {
      autoUpdater.quitAndInstall(true, true);
    }
  });
}
