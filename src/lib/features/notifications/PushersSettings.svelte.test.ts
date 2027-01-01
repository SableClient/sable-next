// @vitest-environment happy-dom

import { render, screen, within } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';

import type { RegisteredPusherView } from '#src/generated/protocol';

vi.mock('#lib/core/context.js');
vi.mock('#lib/config/runtime-config.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#lib/config/runtime-config.js')>()),
  runtimeConfig: vi.fn(() =>
    Promise.resolve({
      push: {
        pushNotifyUrl: 'https://gateway.example.org/_matrix/push/v1/notify',
        vapidPublicKey: 'VAPID',
        webPushAppID: 'moe.sable.webpush',
        nativePushAppID: null,
      },
      gifs: null,
      homeservers: null,
      calls: null,
    })
  ),
}));

import { core as baseCore } from '#lib/core/__mocks__/context.js';

const push = {
  webPushers: vi.fn<() => Promise<RegisteredPusherView[]>>(),
  removePusher: vi.fn<(params: { pushkey: string; app_id: string }) => Promise<void>>(),
};
Object.assign(baseCore, { rpc: { push } });

import PushersSettings from './PushersSettings.svelte';

const gateway: RegisteredPusherView = {
  pushkey: 'KEY-GATEWAY',
  app_id: 'im.vector.app',
  kind: 'http',
  device_display_name: 'Element on phone',
  activated: null,
  gateway: 'https://ntfy.example.org/_matrix/push/v1/notify',
  endpoint: null,
};

const ownServer: RegisteredPusherView = {
  pushkey: 'p256dh-own',
  app_id: 'moe.sable.webpush',
  kind: 'org.matrix.msc4174.webpush',
  device_display_name: 'This browser',
  activated: false,
  gateway: null,
  endpoint: 'https://push.example/sub',
};

afterEach(() => {
  Reflect.deleteProperty(navigator, 'serviceWorker');
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function pushers(count: number): Promise<HTMLElement[]> {
  render(PushersSettings);
  await vi.waitFor(() => {
    expect(screen.getAllByRole('listitem')).toHaveLength(count);
  });
  return screen.getAllByRole('listitem');
}

test('removes a pusher once the inline confirmation is accepted', async () => {
  const user = userEvent.setup();
  push.webPushers.mockResolvedValueOnce([gateway, ownServer]).mockResolvedValueOnce([ownServer]);
  push.removePusher.mockResolvedValue(undefined);

  const [phone] = await pushers(2);
  await user.click(within(phone).getByRole('button', { name: 'Remove' }));
  expect(
    within(phone).getByText('Stop sending notifications to Element on phone?')
  ).toBeInTheDocument();

  await user.click(within(phone).getByRole('button', { name: 'Remove Element on phone' }));
  await vi.waitFor(() => {
    expect(push.removePusher).toHaveBeenCalledWith({
      pushkey: 'KEY-GATEWAY',
      app_id: 'im.vector.app',
    });
  });
});

test('reports a load failure instead of an empty list', async () => {
  push.webPushers.mockRejectedValue(new Error('offline'));

  render(PushersSettings);
  await vi.waitFor(() => {
    expect(screen.getByRole('status')).toHaveTextContent('registered apps could not be loaded');
  });
  expect(screen.queryByText(/No apps are registered/)).not.toBeInTheDocument();
});
