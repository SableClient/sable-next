// @vitest-environment happy-dom

import { render } from '@testing-library/svelte';

import { afterEach, expect, test, vi } from 'vitest';

vi.mock('#lib/core/context.js');

import { core } from '#lib/core/__mocks__/context.js';
import { RecentReactions } from '#lib/emoji/recents.svelte.js';

import MessageQuickReactionsHarness from './MessageQuickReactionsHarness.test.svelte';

afterEach(() => {
  core.rpc.messages.frequentReactions.mockResolvedValue([]);
  vi.restoreAllMocks();
});

test('shows the shared history on the first frame instead of the defaults', async () => {
  core.rpc.messages.frequentReactions.mockResolvedValue(['🐈']);
  let history!: RecentReactions;
  const stop = $effect.root(() => {
    history = new RecentReactions(
      core as unknown as ConstructorParameters<typeof RecentReactions>[0]
    );
  });
  await vi.waitFor(() => {
    expect(history.current).toEqual(['🐈']);
  });

  const { container } = render(MessageQuickReactionsHarness, {
    count: 1,
    onReact: vi.fn(),
    history,
  });

  expect(container.querySelector('.quick-reaction')).toHaveTextContent('🐈');
  stop();
});
