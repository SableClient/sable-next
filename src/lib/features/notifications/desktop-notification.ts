import type { ElectronBridge } from '#lib/platform/electron.js';

export interface PresentedNotification {
  close(): void;
  addEventListener(type: 'click' | 'close', listener: () => void): void;
}

type Listeners = Record<'click' | 'close', (() => void)[]>;

const posted = new Map<number, Listeners>();
let subscribedTo: ElectronBridge | undefined;

function subscribe(bridge: ElectronBridge): void {
  if (subscribedTo === bridge) return;
  subscribedTo = bridge;
  bridge.onNotificationEvent(({ id, event }) => {
    const listeners = posted.get(id);
    if (!listeners) return;
    if (event === 'closed') posted.delete(id);
    for (const listener of listeners[event === 'clicked' ? 'click' : 'close']) listener();
  });
}

async function iconBytes(icon: string | null): Promise<Uint8Array | null> {
  if (icon === null) return null;
  try {
    return new Uint8Array(await (await fetch(icon)).arrayBuffer());
  } catch {
    return null;
  }
}

export async function postDesktopNotification(
  bridge: ElectronBridge,
  alert: { title: string; body: string; icon: string | null; sound: boolean }
): Promise<{ notification: PresentedNotification; playsSound: boolean }> {
  subscribe(bridge);
  const { id, playsSound } = await bridge.showNotification({
    title: alert.title,
    body: alert.body,
    icon: await iconBytes(alert.icon),
    sound: alert.sound,
  });
  const listeners: Listeners = { click: [], close: [] };
  posted.set(id, listeners);
  return {
    playsSound,
    notification: {
      close: () => {
        bridge.closeNotification(id);
      },
      addEventListener: (type, listener) => {
        listeners[type].push(listener);
      },
    },
  };
}
