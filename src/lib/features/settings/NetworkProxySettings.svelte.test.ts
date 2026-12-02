// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';
import type { NetworkProxyView, ProxyInput } from '#src/generated/protocol';
import { CoreError } from '#src/transport';

vi.mock('#lib/core/context.js');
import { core as baseCore } from '#lib/core/__mocks__/context.js';
import NetworkProxySettings from './NetworkProxySettings.svelte';

const networkProxy = vi.fn<() => Promise<NetworkProxyView>>();
const setNetworkProxy = vi.fn<(params: { proxy: ProxyInput | null }) => Promise<void>>();
Object.assign(baseCore, { rpc: { session: { networkProxy, setNetworkProxy } } });

const saved: NetworkProxyView = {
  saved: {
    kind: 'socks5',
    host: 'proxy.example.org',
    port: 1080,
    username: 'me',
    has_password: true,
  },
  unreadable: false,
  restart_needed: false,
};
const user = userEvent.setup();

beforeEach(() => {
  networkProxy.mockReset().mockResolvedValue(saved);
  setNetworkProxy.mockReset().mockResolvedValue(undefined);
});

test('stays hidden where the proxy is unsupported', async () => {
  networkProxy.mockRejectedValue(new CoreError({ code: 'unsupported' }));
  render(NetworkProxySettings);
  await vi.waitFor(() => {
    expect(networkProxy).toHaveBeenCalled();
  });
  expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
});

test('keeps the saved password when the field is left empty', async () => {
  render(NetworkProxySettings);
  const port = await screen.findByLabelText('Port');
  expect(screen.getByText('Leave the password empty to keep the saved one.')).toBeInTheDocument();
  await user.clear(port);
  await user.type(port, '9050');
  await user.click(screen.getByRole('button', { name: 'Save' }));
  expect(setNetworkProxy).toHaveBeenCalledWith({
    proxy: {
      kind: 'socks5',
      host: 'proxy.example.org',
      port: 9050,
      username: 'me',
      password: null,
    },
  });
});

test('sends a typed password', async () => {
  render(NetworkProxySettings);
  await user.type(await screen.findByLabelText('Password'), 'hunter2');
  await user.click(screen.getByRole('button', { name: 'Save' }));
  expect(setNetworkProxy).toHaveBeenCalledWith({
    proxy: {
      kind: 'socks5',
      host: 'proxy.example.org',
      port: 1080,
      username: 'me',
      password: 'hunter2',
    },
  });
});

test('choosing None removes the saved proxy', async () => {
  render(NetworkProxySettings);
  await user.click(await screen.findByRole('combobox', { name: 'Proxy type' }));
  await user.click(await screen.findByRole('option', { name: 'None' }));
  await user.click(screen.getByRole('button', { name: 'Save' }));
  expect(setNetworkProxy).toHaveBeenCalledWith({ proxy: null });
});

test('asks for a restart once the saved proxy differs from the running one', async () => {
  render(NetworkProxySettings);
  await user.type(await screen.findByLabelText('Password'), 'x');
  networkProxy.mockResolvedValue({ ...saved, restart_needed: true });
  await user.click(screen.getByRole('button', { name: 'Save' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Close and reopen the app');
});

test('explains an unreadable saved proxy', async () => {
  networkProxy.mockResolvedValue({ saved: null, unreadable: true, restart_needed: false });
  render(NetworkProxySettings);
  expect(await screen.findByRole('alert')).toHaveTextContent("can't be read on this device");
});

test('reports an invalid address', async () => {
  setNetworkProxy.mockRejectedValue(new CoreError({ code: 'invalid_url' }));
  render(NetworkProxySettings);
  await user.type(await screen.findByLabelText('Password'), 'x');
  await user.click(screen.getByRole('button', { name: 'Save' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Check the host and port.');
});
