import { SvelteMap } from 'svelte/reactivity';

import type { ServerSupportView } from '#src/generated/protocol';

import type { CoreClient } from './client.svelte.js';

const loaded = new SvelteMap<string, ServerSupportView>();
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- read while deriving, so it must not be tracked
const requested = new Set<string>();

/** What the homeserver supports, `null` until the first read lands. */
export function serverSupport(core: CoreClient): ServerSupportView | null {
  const account = core.session?.account_id;
  if (!account) return null;
  const support = loaded.get(account);
  if (support) return support;
  if (!requested.has(account)) {
    requested.add(account);
    core.rpc.session.serverSupport().then(
      (view) => loaded.set(account, view),
      (error: unknown) => {
        requested.delete(account);
        console.debug('[sable] server support unavailable', error);
      }
    );
  }
  return null;
}
