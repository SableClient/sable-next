import { probeFromPage } from '#lib/platform/local-network.js';

export function homeserverUrl(homeserver: string): URL {
  return new URL(homeserver.includes('://') ? homeserver : `https://${homeserver}`);
}

export async function grantLocalNetworkAccess(baseUrl: string): Promise<boolean> {
  try {
    await probeFromPage(new URL('_matrix/client/versions', homeserverUrl(baseUrl)), {
      mode: 'cors',
    });
    return true;
  } catch (error) {
    console.warn('[sable auth] homeserver unreachable from the page', {
      error: error instanceof Error ? error.name : 'unknown',
    });
    return false;
  }
}
