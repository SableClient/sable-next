import * as Sentry from '@sentry/sveltekit';

import type { CoreEvent } from '#src/generated/protocol';

/** A listener that throws must not cost the others an event: views apply diffs by index. */
export function dispatchEvent(
  listeners: Iterable<(event: CoreEvent) => void>,
  event: CoreEvent
): void {
  for (const listener of listeners) {
    try {
      listener(event);
    } catch (error) {
      Sentry.captureException(error, { tags: { source: 'core-event', event: event.type } });
      console.error('[sable transport] event listener failed', error, event.type);
    }
  }
}
