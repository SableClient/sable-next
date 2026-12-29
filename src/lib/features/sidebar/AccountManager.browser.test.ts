import { afterEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

import type { ProfileView, SessionInfo } from '#src/generated/protocol';
import type { PresenceEntry } from '#lib/rooms/presence.svelte.js';

const { getPresence } = vi.hoisted(() => ({
  getPresence: vi.fn<(userId: string) => PresenceEntry | null>(() => null),
}));

vi.mock('#lib/core/context.js', async () => {
  const mock = await import('#lib/core/__mocks__/context.js');
  return { useCoreClient: () => mock.core, provideCoreClient: vi.fn() };
});
vi.mock('#lib/platform/overlay-back.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#lib/platform/overlay-back.svelte.js')>()),
  holdOverlayBack: () => {},
}));
vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));
vi.mock('#lib/rooms/presence.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#lib/rooms/presence.svelte.js')>()),
  usePresenceStore: () => ({ get: getPresence }),
}));

import { core } from '#lib/core/__mocks__/context.js';
import { goto } from '#lib/test-support/app-navigation.js';
import { setPreference } from '#lib/settings/preferences.svelte.js';

import AccountManagerHarness from './AccountManagerHarness.test.svelte';

afterEach(async () => {
  getPresence.mockReset();
  setPreference('presence', 'online');
  setPreference('presenceStatusMessage', '');
  setPreference('sendPresence', true);
  await page.viewport(414, 800);
});

function profileWith(patch: Partial<ProfileView>): ProfileView {
  return {
    user_id: '@alice:example.test',
    display_name: 'Alice',
    avatar_url: null,
    real_name: 'Alice',
    real_avatar_url: null,
    bio: null,
    hero_color: null,
    hero_brightness: null,
    banner_url: null,
    status: null,
    pronouns: [],
    timezone: null,
    name_color_light: null,
    name_color_dark: null,
    animal: null,
    extra: [],
    supporter_awards: null,
    legacy_fields: [],
    ...patch,
  };
}

interface MountOptions {
  saveFails?: () => boolean;
  second?: { account?: Partial<SessionInfo>; profile?: Partial<ProfileView> };
}

async function mount(initial: ProfileView, options: MountOptions = {}) {
  const secondId = options.second?.account?.user_id ?? '@second:example.test';
  const second = profileWith({
    user_id: secondId,
    display_name: 'Second',
    ...options.second?.profile,
  });
  const setProfileField = vi.fn((_field: string, _value: unknown) =>
    options.saveFails?.() ? Promise.reject(new Error('save failed')) : Promise.resolve()
  );
  Object.assign(core, {
    session: { user_id: '@alice:example.test', account_id: 'a1', homeserver: 'example.test' },
    accounts: [
      {
        account_id: 'a1',
        user_id: '@alice:example.test',
        device_id: 'D1',
        homeserver: 'https://example.test',
        needs_reauth: false,
      },
      {
        account_id: 'second-account',
        user_id: '@second:example.test',
        device_id: 'D2',
        homeserver: 'https://example.test',
        needs_reauth: false,
        ...options.second?.account,
      },
    ],
    userProfile: vi.fn((userId: string) => Promise.resolve(userId === secondId ? second : initial)),
    setProfileField,
    switchAccount: vi.fn().mockResolvedValue(undefined),
    removeAccount: vi.fn().mockResolvedValue(undefined),
    profile: vi.fn((userId: string) => (userId === secondId ? second : initial)),
    cachedUserProfile: vi.fn(() => null),
  });
  core.commands = core;
  const screen = await render(AccountManagerHarness);
  const bubble = () => {
    const node = document.querySelector<HTMLElement>('.status-bubble');
    if (!node) throw new Error('the status bubble is not rendered');
    return node;
  };
  return { screen, bubble, setProfileField };
}

for (const [name, width, height] of [
  ['desktop', 1280, 800],
  ['mobile', 412, 915],
] as const) {
  test(`${name}: presence and status stay unchanged until Save`, async () => {
    await page.viewport(width, height);
    setPreference('presence', 'online');
    const { screen, bubble } = await mount(
      profileWith({ status: { text: 'Working on Sable', emoji: null } })
    );
    await expect.poll(() => bubble().textContent).toContain('Working on Sable');
    await userEvent.click(bubble());
    const dialog = screen.getByRole('dialog');
    const editor = dialog.getByRole('textbox', { name: 'Status message' });
    const save = dialog.getByRole('button', { name: 'Save', exact: true });
    await expect.element(save).toBeDisabled();

    await userEvent.click(dialog.getByRole('radio', { name: 'Offline', exact: true }));
    await expect.element(save).toBeEnabled();
    await userEvent.fill(editor.element(), 'Taking a break');
    expect(bubble().textContent).toContain('Online');
    expect(bubble().textContent).toContain('Working on Sable');
    await userEvent.click(dialog.getByRole('button', { name: 'Cancel', exact: true }).first());
    await expect.poll(() => screen.getByRole('dialog').elements().length).toBe(0);
    expect(bubble().textContent).toContain('Online');
    expect(bubble().textContent).toContain('Working on Sable');

    await userEvent.click(bubble());
    await expect
      .element(dialog.getByRole('radio', { name: 'Online', exact: true }))
      .toHaveAttribute('data-selected', 'true');
    await expect.element(editor).toHaveValue('Working on Sable');
    await userEvent.click(dialog.getByRole('radio', { name: 'Away', exact: true }));
    await userEvent.click(save);
    await expect.poll(() => screen.getByRole('dialog').elements().length).toBe(0);
    expect(bubble().textContent).toContain('Away');
    expect(bubble().textContent).toContain('Working on Sable');

    await userEvent.click(bubble());
    await userEvent.click(dialog.getByRole('radio', { name: 'Offline', exact: true }));
    await userEvent.fill(editor.element(), 'Taking a break');
    await userEvent.click(save);
    await expect.poll(() => screen.getByRole('dialog').elements().length).toBe(0);
    expect(bubble().textContent).toContain('Offline');
    expect(bubble().textContent).toContain('Taking a break');
  });

  test(`${name}: a failed status save keeps presence unchanged and preserves the draft`, async () => {
    await page.viewport(width, height);
    setPreference('presence', 'online');
    let failing = true;
    const { screen, bubble } = await mount(
      profileWith({ status: { text: 'Working on Sable', emoji: null } }),
      { saveFails: () => failing }
    );
    await expect.poll(() => bubble().textContent).toContain('Working on Sable');
    await userEvent.click(bubble());
    const dialog = screen.getByRole('dialog');
    const editor = dialog.getByRole('textbox', { name: 'Status message' });
    await userEvent.click(dialog.getByRole('radio', { name: 'Offline', exact: true }));
    await userEvent.fill(editor.element(), 'Taking a break');
    await userEvent.click(dialog.getByRole('button', { name: 'Save', exact: true }));

    await expect
      .poll(() => dialog.getByRole('alert').element().textContent)
      .toContain('Could not save your profile changes.');
    await expect.element(editor).toHaveValue('Taking a break');
    expect(bubble().textContent).toContain('Online');
    expect(bubble().textContent).toContain('Working on Sable');

    failing = false;
    await userEvent.click(dialog.getByRole('button', { name: 'Save', exact: true }));
    await expect.poll(() => screen.getByRole('dialog').elements().length).toBe(0);
    expect(bubble().textContent).toContain('Offline');
    expect(bubble().textContent).toContain('Taking a break');
  });
}

for (const sendPresence of [false, true]) {
  test(`an account without a status ignores another account's saved message with presence sharing ${String(sendPresence)}`, async () => {
    await page.viewport(1280, 800);
    setPreference('sendPresence', sendPresence);
    setPreference('presenceStatusMessage', 'Another account status');
    const { screen, bubble } = await mount(profileWith({}));

    await expect
      .element(screen.getByRole('button', { pressed: true }))
      .toHaveAccessibleName('Active account: Alice, @alice:example.test');
    expect(document.querySelector('.profile-card')?.textContent).not.toContain(
      'Another account status'
    );
    if (!sendPresence) {
      expect(screen.getByRole('region', { name: 'Status', exact: true }).elements()).toHaveLength(
        0
      );
      return;
    }
    expect(bubble().textContent).toContain('What are you up to?');
    await userEvent.click(bubble());
    await expect.element(screen.getByRole('textbox', { name: 'Status message' })).toHaveValue('');
  });

  test(`the account page falls back to its own presence status with presence sharing ${String(sendPresence)}`, async () => {
    await page.viewport(1280, 800);
    setPreference('sendPresence', sendPresence);
    setPreference('presenceStatusMessage', 'Another account status');
    getPresence.mockImplementation((userId) =>
      userId === '@alice:example.test'
        ? {
            presence: 'online',
            statusMessage: 'My presence status',
            lastActiveAgo: null,
            receivedAt: Date.now(),
          }
        : null
    );
    const { screen, bubble } = await mount(profileWith({}));
    const status = () =>
      sendPresence
        ? bubble()
        : screen.getByRole('region', { name: 'Status', exact: true }).element();

    await expect.poll(() => status().textContent).toContain('My presence status');
    expect(status().textContent).not.toContain('Another account status');
  });
}

test('mobile: tapping an account identity switches to that account', async () => {
  await page.viewport(412, 915);
  const { screen } = await mount(profileWith({}));
  await expect.element(screen.getByRole('button', { pressed: true })).toBeDisabled();

  await userEvent.click(screen.getByText('Second', { exact: true }));

  await expect.poll(() => core.switchAccount).toHaveBeenCalledWith('second-account');
  await expect.poll(() => goto.mock.calls.length).toBeGreaterThan(0);
});

test('mobile: switching shows progress and a failed switch can be retried', async () => {
  await page.viewport(412, 915);
  const { screen } = await mount(profileWith({}));
  let settle: { resolve: () => void; reject: (error: Error) => void } = {
    resolve: () => {},
    reject: () => {},
  };
  const switchAccount = vi.fn(
    () =>
      new Promise<void>((resolve, reject) => {
        settle = { resolve, reject };
      })
  );
  Object.assign(core, { switchAccount });
  const account = screen.getByRole('button', {
    name: 'Switch account: Second, @second:example.test',
    exact: true,
  });
  await expect.element(account).toBeVisible();

  await userEvent.click(account);
  await expect.element(account).toHaveAttribute('aria-busy', 'true');
  await expect.element(account.getByText('Switching…', { exact: true })).toBeVisible();
  await expect.element(account).toBeDisabled();
  settle.reject(new Error('no'));
  await expect
    .poll(() => document.querySelector('.account-list [role="alert"]')?.textContent.trim())
    .toBe('Could not switch accounts. Try again.');
  await expect.element(account).toBeEnabled();
  await expect.element(account).toHaveAttribute('aria-busy', 'false');
  await expect
    .element(screen.getByRole('button', { pressed: true }))
    .toHaveAccessibleName('Active account: Alice, @alice:example.test');

  await userEvent.click(account);
  await expect.poll(() => switchAccount.mock.calls.length).toBe(2);
  settle.resolve();
  await expect.poll(() => goto.mock.calls.length).toBeGreaterThan(0);
});

test('the own profile loads once the core reports it changed after a failed first load', async () => {
  let notify: (userId: string) => void = () => {};
  Object.assign(core, {
    session: { user_id: '@alice:example.test', account_id: 'a1', homeserver: 'example.test' },
    accounts: [],
    userProfile: vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(profileWith({ display_name: 'Alice Online' })),
    onProfileChanged: vi.fn((listener: (userId: string) => void) => {
      notify = listener;
      return () => {};
    }),
    profile: vi.fn(() => null),
    cachedUserProfile: vi.fn(() => null),
  });
  core.commands = core;
  const screen = await render(AccountManagerHarness);
  await expect.element(screen.getByRole('heading', { name: '@alice:example.test' })).toBeVisible();

  notify('@alice:example.test');

  await expect.element(screen.getByRole('heading', { name: 'Alice Online' })).toBeVisible();
});
