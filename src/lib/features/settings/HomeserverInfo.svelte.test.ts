// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ copyText: vi.fn(() => Promise.resolve()) }));

vi.mock('#lib/core/context.js');
vi.mock('#lib/platform/clipboard.js', () => ({ copyText: mocks.copyText }));

import { core } from '#lib/core/__mocks__/context.js';
import HomeserverInfo from './HomeserverInfo.svelte';

test('the homeserver version can be copied', async () => {
  Object.assign(core.rpc.session, {
    homeserverInfo: vi.fn(() =>
      Promise.resolve({
        homeserver: 'https://matrix.example.org/',
        server: { name: 'Synapse', version: '1.140.0' },
      })
    ),
  });
  const user = userEvent.setup();
  render(HomeserverInfo);

  await user.click(await screen.findByRole('button', { name: 'Copy' }));

  expect(mocks.copyText).toHaveBeenCalledWith('1.140.0');
});
