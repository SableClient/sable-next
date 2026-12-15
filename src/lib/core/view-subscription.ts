import type { CoreClient } from '#lib/core/client.svelte.js';
import type { CoreEvent, SubscriptionId } from '#src/generated/protocol';

import { bufferSubscription } from './buffered-subscription.js';

interface View<Opened extends { subscription: SubscriptionId }, Change> {
  open: () => Promise<Opened>;
  select: (event: CoreEvent) => { subscription: SubscriptionId; diffs: readonly Change[] } | null;
  /** `held` are the changes that arrived before `open` resolved. */
  opened: (opened: Opened, held: readonly Change[]) => void;
  update: (changes: readonly Change[]) => void;
  failed?: (error: unknown) => void;
}

/** Opens a core view and applies its pushed changes until the returned function closes it. */
export function openView<Opened extends { subscription: SubscriptionId }, Change>(
  core: Pick<CoreClient, 'rpc' | 'subscribeEvents'>,
  view: View<Opened, Change>
): () => void {
  let closed = false;
  let subscription: SubscriptionId | null = null;
  const buffered = bufferSubscription<CoreEvent, Change, Change>(
    (listener) => core.subscribeEvents(listener),
    view.select,
    (held, changes) => [...held, ...changes],
    view.update
  );
  const release = (id: SubscriptionId) => {
    core.rpc.timeline.unsubscribe({ subscription: id }).catch((error: unknown) => {
      console.debug('[sable core] view not unsubscribed', error);
    });
  };

  view.open().then(
    (opened) => {
      if (closed) {
        release(opened.subscription);
        return;
      }
      subscription = opened.subscription;
      view.opened(opened, buffered.activate(opened.subscription, []));
    },
    (error: unknown) => {
      if (!closed) view.failed?.(error);
    }
  );

  return () => {
    closed = true;
    buffered.stop();
    if (subscription !== null) release(subscription);
  };
}
