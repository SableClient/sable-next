import { goto } from '$app/navigation';
import { resolve } from '$app/paths';

import { reportTarget } from '#lib/deployment/links.js';
import { describePlatform } from '#lib/platform/diagnostics.js';
import { openExternalUrl, opensExternalUrls } from '#lib/platform/external-links.js';
import { roomPathParamFromId } from '#lib/rooms/room-list.svelte.js';

export interface ProblemReport {
  room: string;
  description: string;
}

export const pendingReport = $state<{ current: ProblemReport | null }>({ current: null });

async function openUrl(url: string): Promise<void> {
  if (opensExternalUrls()) {
    const opened = await openExternalUrl(url).then(
      () => true,
      (error: unknown) => {
        console.debug('[sable report] opening the bug report link externally failed', error);
        return false;
      }
    );
    if (opened) return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

export async function reportProblem(details = ''): Promise<void> {
  const target = reportTarget();
  if (target === null) return;
  if (target.kind === 'url') {
    await openUrl(target.url);
    return;
  }
  const version = `v${import.meta.env.VITE_APP_VERSION ?? 'dev'}`;
  const environment = `Sable ${version} on ${await describePlatform()}`;
  pendingReport.current = {
    room: target.room,
    description: [environment, details].filter(Boolean).join('\n\n'),
  };
  await goto(resolve('/(app)/to/[...permalink]', { permalink: roomPathParamFromId(target.room) }));
}
