import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const CAPTURE_APP_POLL_MS = 15_000;

const CAPTURE_APPS: ReadonlySet<string> = new Set([
  'obs',
  'obs32',
  'obs64',
  'obs-studio',
  'streamlabs desktop',
  'streamlabs obs',
  'slobs',
  'xsplit.core',
  'xsplit broadcaster',
  'twitchstudio',
  'twitch studio',
  'vmix',
  'vmix64',
  'wirecast',
  'prismlivestudio',
]);

export function isCaptureApp(processName: string): boolean {
  return CAPTURE_APPS.has(
    processName
      .trim()
      .toLowerCase()
      .replace(/\.exe$/, '')
  );
}

export function parseTasklist(output: string): string[] {
  return output.split(/\r?\n/).flatMap((line) => {
    const name = /^"([^"]*)"/.exec(line)?.[1];
    return name === undefined ? [] : [name];
  });
}

export async function listProcessNames(): Promise<string[]> {
  const options = { windowsHide: true, timeout: 10_000, maxBuffer: 16 * 1024 * 1024 };
  if (process.platform === 'win32') {
    const { stdout } = await execFileAsync('tasklist', ['/fo', 'csv', '/nh'], options);
    return parseTasklist(stdout);
  }
  const { stdout } = await execFileAsync('ps', ['axco', 'comm='], options);
  return stdout.split('\n');
}

export class CaptureAppMonitor {
  private timer: ReturnType<typeof setInterval> | undefined;
  private polling = false;
  private running = false;

  constructor(
    private readonly list: () => Promise<readonly string[]>,
    private readonly onChange: (running: boolean) => void,
    private readonly intervalMs = CAPTURE_APP_POLL_MS
  ) {}

  watch(on: boolean): void {
    if (!on) {
      clearInterval(this.timer);
      this.timer = undefined;
      this.running = false;
      return;
    }
    if (this.timer !== undefined) return;
    this.timer = setInterval(() => void this.poll(), this.intervalMs);
    this.timer.unref();
    void this.poll();
  }

  private async poll(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    const running = await this.list()
      .then((names) => names.some(isCaptureApp))
      .catch(() => false);
    this.polling = false;
    if (this.timer === undefined || running === this.running) return;
    this.running = running;
    this.onChange(running);
  }
}
