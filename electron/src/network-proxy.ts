import { app, session, type ProxyConfig } from 'electron';
import { autoUpdater } from 'electron-updater';

export const UNREACHABLE_PROXY = 'http://127.0.0.1:1';

let proxied = false;

export async function setWindowProxy(proxy: string | null): Promise<void> {
  // `system` would override the `--proxy-server` switch.
  if (proxy === null && !proxied) return;
  proxied = proxy !== null;
  const config: ProxyConfig = proxy === null ? { mode: 'system' } : { proxyRules: proxy };
  const sessions = [session.defaultSession, autoUpdater.netSession];
  await Promise.all([app, ...sessions].map((target) => target.setProxy(config)));
  await Promise.all(sessions.map((target) => target.closeAllConnections()));
}
