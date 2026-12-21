import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type {
  DesktopNotificationEvent,
  DesktopNotificationRequest,
  ShownDesktopNotification,
} from '../../src/lib/platform/desktop-notification-types';

interface NativeNotifications {
  showNotification(request: {
    appName: string;
    appId: string;
    title: string;
    body: string;
    icon?: string;
    sound?: string;
  }): Promise<ShownDesktopNotification>;
  closeNotification(id: number): Promise<void>;
  notificationsInhibited(): Promise<boolean>;
  watchNotificationEvents(notify: (json: string) => void): void;
}

const MAX_ICON_BYTES = 2_000_000;
const MAX_SOUND_BYTES = 8_000_000;
const SOUND_FILE = 'notification-sound.wav';
const ICON_DIR = 'notification-icons';

function bytesOf(value: unknown, limit: number): Uint8Array | null {
  const bytes = value instanceof ArrayBuffer ? new Uint8Array(value) : value;
  return bytes instanceof Uint8Array && bytes.byteLength <= limit ? bytes : null;
}

export function validRequest(value: unknown): value is DesktopNotificationRequest {
  if (typeof value !== 'object' || value === null) return false;
  const { title, body, icon, sound } = value as Record<string, unknown>;
  return (
    typeof title === 'string' &&
    typeof body === 'string' &&
    typeof sound === 'boolean' &&
    (icon === null || bytesOf(icon, MAX_ICON_BYTES) !== null)
  );
}

export class DesktopNotifications {
  #native: NativeNotifications | undefined;
  #shown = new Map<number, string | undefined>();
  #sound: string | undefined;
  #icons = 0;

  constructor(
    readonly dir: string,
    readonly appName: string,
    readonly appId: string,
    readonly send: (event: DesktopNotificationEvent) => void,
    readonly load: () => NativeNotifications = () =>
      createRequire(join(__dirname, 'main.cjs'))(
        join(__dirname, 'sable_node.node')
      ) as NativeNotifications
  ) {}

  #open(): NativeNotifications {
    if (this.#native) return this.#native;
    const native = this.load();
    native.watchNotificationEvents((json) => {
      const event = JSON.parse(json) as DesktopNotificationEvent;
      if (!this.#shown.has(event.id)) return;
      if (event.event === 'closed') this.#forget(event.id);
      this.send(event);
    });
    this.#native = native;
    return native;
  }

  #forget(id: number): void {
    const icon = this.#shown.get(id);
    this.#shown.delete(id);
    if (icon) void rm(icon, { force: true });
  }

  async show(request: DesktopNotificationRequest): Promise<ShownDesktopNotification> {
    const native = this.#open();
    const bytes = request.icon && bytesOf(request.icon, MAX_ICON_BYTES);
    let icon: string | undefined;
    if (bytes) {
      icon = join(this.dir, ICON_DIR, String(this.#icons++));
      await mkdir(join(this.dir, ICON_DIR), { recursive: true });
      await writeFile(icon, bytes);
    }
    try {
      const shown = await native.showNotification({
        appName: this.appName,
        appId: this.appId,
        title: request.title,
        body: request.body,
        icon: icon && pathToFileURL(icon).href,
        sound: request.sound ? this.#sound : undefined,
      });
      this.#shown.set(shown.id, icon);
      return shown;
    } catch (error) {
      if (icon) void rm(icon, { force: true });
      throw error;
    }
  }

  async close(id: number): Promise<void> {
    if (this.#shown.has(id)) await this.#open().closeNotification(id);
  }

  async inhibited(): Promise<boolean> {
    return this.#open().notificationsInhibited();
  }

  async setSound(wav: unknown): Promise<void> {
    const file = join(this.dir, SOUND_FILE);
    const bytes = bytesOf(wav, MAX_SOUND_BYTES);
    if (!bytes) {
      this.#sound = undefined;
      await rm(file, { force: true });
      return;
    }
    await mkdir(this.dir, { recursive: true });
    await writeFile(`${file}.tmp`, bytes);
    await rename(`${file}.tmp`, file);
    this.#sound = file;
  }
}

export function clearNotificationIcons(dir: string): Promise<void> {
  return rm(join(dir, ICON_DIR), { recursive: true, force: true });
}
