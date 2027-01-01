// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';

import type { LoginFlowsView } from '#src/generated/protocol';

vi.mock('#lib/core/context.js');
vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));
vi.mock('$app/state', () => ({
  page: {
    url: new URL('http://localhost/login'),
    route: { id: '/(auth)/login' },
    state: {},
  },
}));

import { core } from '#lib/core/__mocks__/context.js';
import AuthFlow from './AuthFlow.svelte';

const flows: LoginFlowsView = {
  password: true,
  oidc: false,
  oidc_registration: false,
  qr_login: false,
  sso: false,
  oauth_aware_preferred: false,
  sso_identity_providers: [],
};

test('another homeserver can be chosen while the default one does not answer', async () => {
  const loginFlows = vi.fn((server: string) =>
    server === 'matrix.org' ? new Promise<LoginFlowsView>(() => {}) : Promise.resolve(flows)
  );
  Object.assign(core, { status: 'signed-out', accounts: [], auth: { loginFlows } });
  render(AuthFlow);

  const homeserver = await screen.findByRole('combobox', { name: 'Account provider' });
  expect(loginFlows).toHaveBeenCalledWith('matrix.org');

  const user = userEvent.setup();
  await user.clear(homeserver);
  await user.type(homeserver, 'example.org');
  await user.tab();

  expect(loginFlows).toHaveBeenLastCalledWith('example.org');
  expect(await screen.findByLabelText('Password', { selector: 'input' })).toBeEnabled();
});
