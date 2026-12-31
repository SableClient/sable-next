import type { CoreEvent, SubscriptionId } from '#src/generated/protocol';

/** Holds a view's changes until the call that opened it returns its id. */
export function bufferSubscription<Change>(
  subscribeEvents: (listener: (event: CoreEvent) => void) => () => void,
  select: (event: CoreEvent) => { subscription: SubscriptionId; diffs: readonly Change[] } | null,
  update: (changes: readonly Change[]) => void
) {
  let subscription: SubscriptionId | null = null;
  const buffered = new Map<SubscriptionId, Change[]>();
  const stop = subscribeEvents((event) => {
    const selected = select(event);
    if (!selected) return;

    if (subscription === null) {
      const held = buffered.get(selected.subscription);
      if (held) held.push(...selected.diffs);
      else buffered.set(selected.subscription, [...selected.diffs]);
    } else if (selected.subscription === subscription) {
      update(selected.diffs);
    }
  });

  return {
    activate(opened: SubscriptionId): readonly Change[] {
      subscription = opened;
      const held = buffered.get(opened) ?? [];
      buffered.clear();
      return held;
    },
    stop,
  };
}
