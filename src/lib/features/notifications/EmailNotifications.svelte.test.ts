// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';

import type { RegisteredPusherView } from '#src/generated/protocol';

vi.mock('#lib/core/context.js');

import { core as baseCore } from '#lib/core/__mocks__/context.js';

const account = { contacts: vi.fn<() => Promise<string[]>>() };
const push = {
  webPushers: vi.fn<() => Promise<RegisteredPusherView[]>>(),
  setEmailPusher: vi.fn<(params: { address: string }) => Promise<void>>(),
  removePusher: vi.fn<(params: { pushkey: string; app_id: string }) => Promise<void>>(),
};
Object.assign(baseCore, { rpc: { account, push } });

import EmailNotifications from './EmailNotifications.svelte';

const emailPusher = (pushkey: string): RegisteredPusherView => ({
  pushkey,
  app_id: 'm.email',
  kind: 'email',
  device_display_name: pushkey,
  activated: null,
  gateway: null,
  endpoint: null,
});

beforeEach(() => {
  vi.clearAllMocks();
  push.setEmailPusher.mockResolvedValue(undefined);
  push.removePusher.mockResolvedValue(undefined);
});

test('turning on an address registers an email pusher for it', async () => {
  account.contacts.mockResolvedValue(['alice@example.org']);
  push.webPushers.mockResolvedValueOnce([]).mockResolvedValue([emailPusher('alice@example.org')]);
  render(EmailNotifications);

  const toggle = await screen.findByRole('switch', {
    name: 'Email notifications to alice@example.org',
  });
  expect(toggle).toHaveAttribute('aria-checked', 'false');
  await userEvent.click(toggle);

  expect(push.setEmailPusher).toHaveBeenCalledWith({ address: 'alice@example.org' });
  await vi.waitFor(() => {
    expect(toggle).toHaveAttribute('aria-checked', 'true');
  });
});

test('turning off an address removes its m.email pusher', async () => {
  account.contacts.mockResolvedValue(['alice@example.org']);
  push.webPushers.mockResolvedValueOnce([emailPusher('alice@example.org')]).mockResolvedValue([]);
  render(EmailNotifications);

  await userEvent.click(
    await screen.findByRole('switch', { name: 'Email notifications to alice@example.org' })
  );

  expect(push.removePusher).toHaveBeenCalledWith({
    pushkey: 'alice@example.org',
    app_id: 'm.email',
  });
});

test('an account without an email address is told to add one', async () => {
  account.contacts.mockResolvedValue([]);
  push.webPushers.mockResolvedValue([]);
  render(EmailNotifications);

  expect(
    await screen.findByText('Add an email address to your account to get notifications by email.')
  ).toBeInTheDocument();
  expect(screen.queryByRole('switch')).toBeNull();
});

test('a homeserver that refuses email pushers says so', async () => {
  account.contacts.mockResolvedValue(['alice@example.org']);
  push.webPushers.mockResolvedValue([]);
  push.setEmailPusher.mockRejectedValue(new Error('M_UNKNOWN'));
  render(EmailNotifications);

  await userEvent.click(
    await screen.findByRole('switch', { name: 'Email notifications to alice@example.org' })
  );

  expect(
    await screen.findByText(
      'Email notifications could not be changed. Your homeserver may not send email.'
    )
  ).toBeInTheDocument();
});

test('a failed load says so instead of offering switches', async () => {
  account.contacts.mockRejectedValue(new Error('offline'));
  push.webPushers.mockResolvedValue([]);
  render(EmailNotifications);

  expect(await screen.findByText('Email notifications could not be loaded.')).toBeInTheDocument();
  expect(screen.queryByRole('switch')).toBeNull();
});
