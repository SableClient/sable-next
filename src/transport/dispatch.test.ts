import { expect, test, vi } from 'vitest';

import type { CoreEvent } from '#src/generated/protocol';

const captureException = vi.hoisted(() => vi.fn());
vi.mock('@sentry/sveltekit', () => ({ captureException }));

import { dispatchEvent } from './dispatch';

test('a throwing listener does not keep an event from the others', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const event: CoreEvent = { type: 'timeline_diff', subscription: 1, diffs: [] };
  const next = vi.fn();

  dispatchEvent(
    [
      () => {
        throw new Error('listener exploded');
      },
      next,
    ],
    event
  );

  expect(next).toHaveBeenCalledWith(event);
  expect(captureException).toHaveBeenCalledOnce();
});
