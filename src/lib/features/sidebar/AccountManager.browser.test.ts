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
import { mediaViewerState } from '#lib/ui/media/media-viewer-state.svelte.ts';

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

  test(`the account page shows the saved profile status with presence sharing ${String(sendPresence)}`, async () => {
    await page.viewport(1280, 800);
    setPreference('sendPresence', sendPresence);
    const { screen, bubble, setProfileField } = await mount(
      profileWith({
        status: { text: 'Working on Sable', emoji: '🚀' },
        legacy_fields: ['chat.commet.profile_status'],
      })
    );
    const status = () =>
      sendPresence
        ? bubble()
        : screen.getByRole('region', { name: 'Status', exact: true }).element();
    await expect.poll(() => status().textContent).toContain('Working on Sable');
    expect(status().textContent).toContain('🚀');
    expect(document.querySelector('.profile-card')?.textContent).not.toContain(
      'What are you up to?'
    );
    if (!sendPresence) return;

    expect(document.querySelectorAll('.profile-card-status')).toHaveLength(0);
    await userEvent.click(bubble());
    await expect.element(screen.getByRole('radio', { name: 'Online', exact: true })).toHaveFocus();
    const editor = screen.getByRole('textbox', { name: 'Status message' });
    await expect.element(editor).toHaveValue('Working on Sable');
    await userEvent.fill(editor.element(), 'Taking a break');
    await userEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
    await expect.poll(() => screen.getByRole('dialog').elements().length).toBe(0);
    expect(status().textContent).toContain('Taking a break');
    expect(status().textContent).toContain('🚀');
    expect(setProfileField).toHaveBeenCalledWith('org.matrix.msc4426.status', {
      text: 'Taking a break',
      emoji: '🚀',
    });
    expect(setProfileField).toHaveBeenCalledWith('chat.commet.profile_status', null);

    await userEvent.click(status());
    await expect.element(screen.getByRole('radio', { name: 'Online', exact: true })).toHaveFocus();
    await expect.element(editor).toHaveValue('Taking a break');
    await userEvent.fill(editor.element(), '');
    await expect.element(screen.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();
    await userEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
    await expect.poll(() => status().textContent).toContain('What are you up to?');
    expect(setProfileField).toHaveBeenCalledWith('org.matrix.msc4426.status', null);
  });
}

test('mobile: the account page omits the profile biography', async () => {
  await page.viewport(412, 915);
  const { screen } = await mount(profileWith({ bio: '<p>My profile biography.</p>' }));

  await expect
    .element(screen.getByRole('button', { name: 'Edit profile', exact: true }))
    .toBeVisible();
  expect(screen.getByRole('heading', { name: 'Biography' }).elements()).toHaveLength(0);
  expect(screen.getByText('My profile biography.', { exact: true }).elements()).toHaveLength(0);
});

test('mobile: tapping an account identity switches to that account', async () => {
  await page.viewport(412, 915);
  const { screen } = await mount(profileWith({}));
  await expect.element(screen.getByRole('button', { pressed: true })).toBeDisabled();

  await userEvent.click(screen.getByText('Second', { exact: true }));

  await expect.poll(() => core.switchAccount).toHaveBeenCalledWith('second-account');
  await expect.poll(() => goto.mock.calls.length).toBeGreaterThan(0);
});

test('mobile: account options do not select the account', async () => {
  await page.viewport(412, 915);
  const { screen } = await mount(profileWith({}));
  await userEvent.click(
    screen.getByRole('button', { name: 'More options: @second:example.test', exact: true })
  );
  await expect.element(screen.getByRole('menuitem', { name: 'Remove account' })).toBeVisible();
  expect(core.switchAccount).not.toHaveBeenCalled();

  await userEvent.click(screen.getByRole('menuitem', { name: 'Remove account' }));
  const confirmation = screen.getByRole('dialog', { name: 'Remove this account?' });
  await expect.element(confirmation.getByText('Second', { exact: true })).toBeVisible();
  await expect
    .element(confirmation.getByText('@second:example.test', { exact: true }))
    .toBeVisible();
  await userEvent.click(confirmation.getByRole('button', { name: 'Cancel', exact: true }));
  await expect.poll(() => screen.getByRole('dialog').elements().length).toBe(0);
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

test.each([
  ['avatar_url', 'View avatar of Alice'],
  ['banner_url', 'View banner of Alice'],
])('opens own profile image %s', async (field, label) => {
  const source = `mxc://example.test/${field}`;
  const { screen } = await mount(profileWith({ [field]: source }));
  await userEvent.click(screen.getByRole('button', { name: label, exact: true }));
  await expect
    .element(screen.getByRole('dialog', { name: 'Media viewer', exact: true }))
    .toBeVisible();
  await expect.poll(() => core.fetchMedia).toHaveBeenCalledWith(source, 0, 0);

  mediaViewerState.close();
});

test('status emoji can be picked and cleared without changing the text', async () => {
  await page.viewport(1280, 800);
  const { screen, bubble, setProfileField } = await mount(
    profileWith({ status: { text: 'Working', emoji: '🚀' } })
  );
  await expect.poll(() => bubble().textContent).toContain('🚀');
  await userEvent.click(bubble());
  await userEvent.click(page.getByRole('button', { name: 'Choose status emoji' }));
  await userEvent.fill(page.getByRole('searchbox', { name: 'Search emoji and emotes' }), 'fire');
  await userEvent.click(page.getByRole('gridcell', { name: 'fire', exact: true }));
  await userEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
  await expect
    .poll(() => setProfileField.mock.calls)
    .toEqual([['org.matrix.msc4426.status', { text: 'Working', emoji: '🔥' }]]);
  await expect.poll(() => bubble().textContent).toContain('🔥');

  await userEvent.click(bubble());
  await userEvent.click(page.getByRole('button', { name: 'Choose status emoji' }));
  await userEvent.click(page.getByRole('button', { name: 'Remove status emoji' }));
  await userEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
  await expect
    .poll(() => setProfileField.mock.calls.at(-1))
    .toEqual(['org.matrix.msc4426.status', { text: 'Working', emoji: '' }]);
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

async function expectCompactIdentity(): Promise<void> {
  await document.fonts.ready;
  const card = document.querySelector('.profile-card');
  const avatarElement = card?.querySelector('.profile-card-avatar');
  const name = card?.querySelector('.profile-card-name');
  const id = card?.querySelector('.profile-card-user-id');
  if (!card || !avatarElement || !name || !id)
    throw new Error('The profile identity is not laid out.');
  const status = card
    .querySelector('.status-bubble, .profile-card-status')
    ?.getBoundingClientRect();
  const avatar = avatarElement.getBoundingClientRect();
  const nameRange = document.createRange();
  nameRange.selectNodeContents(name);
  const idRange = document.createRange();
  idRange.selectNodeContents(id);

  const avatarGap = name.getBoundingClientRect().top - Math.max(avatar.bottom, status?.bottom ?? 0);
  const textGap = idRange.getBoundingClientRect().top - nameRange.getBoundingClientRect().bottom;
  expect(avatarGap).toBeGreaterThanOrEqual(8);
  expect(avatarGap).toBeLessThanOrEqual(12);
  expect(textGap).toBeGreaterThanOrEqual(0);
  expect(textGap).toBeLessThanOrEqual(8);
  expect(id.getBoundingClientRect().height).toBeGreaterThanOrEqual(48);
}

function surface(element: Element): string[] {
  const style = getComputedStyle(element);
  return [style.backgroundColor, style.borderColor, style.borderRadius];
}

function box(element: Element): DOMRect {
  return element.getBoundingClientRect();
}

test('mobile: settings are below the profile card and editing stays inside it', async () => {
  await page.viewport(412, 915);
  const { screen } = await mount(profileWith({ display_name: 'Alice' }));
  await expect.element(screen.getByRole('heading', { name: 'Accounts' })).toBeVisible();
  await expectCompactIdentity();

  const card = box(requireElement('.profile-card'));
  const cover = box(requireElement('.profile-card-cover'));
  const status = box(requireElement('.status-bubble'));
  const name = box(requireElement('.profile-card-name'));
  expect(status.top).toBeLessThan(cover.bottom);
  expect(status.bottom).toBeGreaterThan(cover.bottom);
  expect(status.bottom).toBeLessThanOrEqual(name.top);

  const settings = screen.getByRole('button', { name: 'Settings', exact: true });
  const editProfile = screen.getByRole('button', { name: 'Edit profile', exact: true });
  await expect.element(editProfile).toBeVisible();
  expect(settings.element().querySelectorAll('svg')).toHaveLength(1);
  const settingsBox = box(settings.element());
  const editBox = box(editProfile.element());
  const accounts = box(screen.getByRole('heading', { name: 'Accounts' }).element());
  expect(settingsBox.height).toBeGreaterThanOrEqual(36);
  expect(editBox.height).toBeGreaterThanOrEqual(36);
  expect(settingsBox.left).toBeGreaterThanOrEqual(card.left);
  expect(settingsBox.right).toBeLessThanOrEqual(card.right);
  expect(settingsBox.top).toBeGreaterThanOrEqual(editBox.bottom);
  expect(settingsBox.bottom).toBeLessThanOrEqual(card.bottom);
  expect(editBox.left).toBeGreaterThan(card.left);
  expect(editBox.right).toBeLessThan(card.right);
  expect(editBox.top).toBeGreaterThanOrEqual(name.bottom);
  expect(editBox.bottom).toBeLessThanOrEqual(card.bottom);
  expect(settingsBox.bottom).toBeLessThanOrEqual(accounts.top);

  const addAccount = screen.getByRole('button', { name: 'Add account' }).element();
  const logout = screen.getByRole('button', { name: 'Log out' }).element();
  expect(box(addAccount).height).toBeGreaterThanOrEqual(36);
  expect(box(logout).height).toBeGreaterThanOrEqual(44);
  expect(box(logout).width).toBeLessThanOrEqual(card.width);
  const switchAccount = screen.getByRole('button', {
    name: 'Switch account: Second, @second:example.test',
    exact: true,
  });
  await expect.element(switchAccount).toBeVisible();
  await expect.element(switchAccount.getByText('Switch', { exact: true })).toBeVisible();
  for (const button of [addAccount, logout]) {
    expect(surface(button)).toEqual(surface(settings.element()));
  }

  await userEvent.click(settings);
  expect(goto).toHaveBeenLastCalledWith('/settings');
  await userEvent.click(editProfile);
  expect(goto).toHaveBeenLastCalledWith('/settings/account');
});

function requireElement(selector: string): Element {
  const element = document.querySelector(selector);
  if (!element) throw new Error(`${selector} is not rendered`);
  return element;
}

test('mobile: account controls fit a narrow screen with larger text', async () => {
  await page.viewport(320, 780);
  const reauthId = '@same-display-name-but-work-account:work.example.test';
  document.documentElement.style.setProperty('--text-scale', '1.5');
  try {
    const { screen } = await mount(profileWith({ display_name: 'Taylor' }), {
      second: {
        account: { needs_reauth: true, user_id: reauthId },
        profile: { display_name: 'Taylor' },
      },
    });
    const reauthenticate = screen.getByRole('button', {
      name: `Sign in again: Taylor, ${reauthId}`,
      exact: true,
    });
    await expect.element(reauthenticate).toBeVisible();
    await expectCompactIdentity();
    await expect.element(reauthenticate.getByText('Signed out', { exact: true })).toBeVisible();
    await expect.element(reauthenticate.getByText(reauthId, { exact: true })).toBeVisible();
    const manager = requireElement('.account-manager');
    expect(manager.scrollWidth).toBeLessThanOrEqual(manager.clientWidth);

    const row = reauthenticate.element();
    const idBox = box(requireChild(row, '.account-id'));
    const avatarBox = box(requireChild(row, '.avatar-root'));
    const nameBox = box(requireChild(row, '.account-name'));
    expect(idBox.left).toBeLessThanOrEqual(avatarBox.left + 1);
    expect(idBox.top).toBeGreaterThanOrEqual(nameBox.bottom);
    const options = screen.getByRole('button', { name: `More options: ${reauthId}`, exact: true });
    expect(box(options.element()).top).toBeLessThan(idBox.top);
    const active = screen.getByRole('button', { pressed: true }).element();
    const activeId = box(requireChild(active, '.account-id'));
    const activeBadge = box(requireChild(active, '.status-badge'));
    expect(Math.abs(activeBadge.left - activeId.left)).toBeLessThanOrEqual(1);

    await userEvent.click(reauthenticate);
    expect(goto).toHaveBeenLastCalledWith(
      '/login?addAccount=1&reauth=second-account&server=https%3A%2F%2Fexample.test'
    );
  } finally {
    document.documentElement.style.removeProperty('--text-scale');
  }
});

function requireChild(parent: Element, selector: string): Element {
  const element = parent.querySelector(selector);
  if (!element) throw new Error(`${selector} is not rendered`);
  return element;
}

test('mobile: custom profile colors keep a distinct avatar and touch controls are at least 44px', async () => {
  await page.viewport(412, 915);
  const { screen } = await mount(profileWith({ hero_color: '#875394', display_name: 'Taylor' }));
  const card = requireElement('.profile-card');
  await expect.poll(() => card.classList.contains('tinted')).toBe(true);
  await expect.poll(() => card.querySelector('.avatar-fallback')).not.toBeNull();
  const fallback = requireChild(card, '.avatar-fallback');
  expect(getComputedStyle(fallback).backgroundColor).not.toBe(
    getComputedStyle(card).backgroundColor
  );
  expect(box(requireChild(card, '.profile-card-user-id')).height).toBeGreaterThanOrEqual(48);

  await userEvent.click(requireElement('.status-bubble'));
  const dialog = screen.getByRole('dialog');
  await expect.element(dialog).toBeVisible();
  for (const target of [
    requireChild(dialog.element(), '.bottom-sheet-handle'),
    dialog.getByRole('textbox', { name: 'Status message' }).element(),
  ]) {
    expect(box(target).height).toBeGreaterThanOrEqual(48);
  }
  expect(
    box(dialog.getByRole('button', { name: 'Cancel', exact: true }).first().element()).height
  ).toBeGreaterThanOrEqual(44);
});
