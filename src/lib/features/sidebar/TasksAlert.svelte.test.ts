// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';

vi.mock('#lib/core/context.js');

import { core } from '#lib/core/__mocks__/context.js';
import Harness from './TasksAlertHarness.test.svelte';

afterEach(() => {
  core.tasks = [];
});

test('a failed join says why and can be dismissed', async () => {
  core.tasks = [
    {
      id: 1,
      kind: { type: 'join', address: '#closed:example.org' },
      failure: { code: 'banned', reason: 'spam' },
    },
  ];
  core.rpc.tasks.dismissFailed.mockResolvedValue(null);
  render(Harness);

  expect(screen.getByText("Something didn't finish")).toBeInTheDocument();
  expect(screen.getByText(/spam/)).toBeInTheDocument();

  await userEvent.setup().click(screen.getByRole('button', { name: 'Dismiss' }));
  expect(core.rpc.tasks.dismissFailed).toHaveBeenCalledOnce();
});
