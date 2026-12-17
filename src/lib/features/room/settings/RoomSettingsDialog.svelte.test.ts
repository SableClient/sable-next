// @vitest-environment happy-dom

import { render, screen, type RenderResult } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { tick } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';

import type {
  AbbreviationView,
  RoomPermissionsView,
  RoomListItemView,
} from '#src/generated/protocol';

vi.mock('#lib/core/context.js');
vi.mock('#lib/rooms/room-list.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#lib/rooms/room-list.svelte.js')>()),
  useRoomList: () => ({ rooms: [], roomSpaces: () => undefined, labelFor: (id: string) => id }),
}));

import { core as baseCore } from '#lib/core/__mocks__/context.js';
import { withCounts } from '#lib/rooms/summary-fixtures.js';

const core = baseCore;
Object.assign(core.rpc.members, { powerLevels: vi.fn() });
Object.assign(core.rpc.room_state, { eventsRaw: vi.fn().mockResolvedValue([]) });
Object.assign(core.rpc.rooms, { aliases: vi.fn(), directoryVisibility: vi.fn() });
const spaces = Object.assign(baseCore.rpc.spaces, { roomHasSpaceParent: vi.fn() });
vi.mock('#lib/i18n.js', () => import('#lib/test-support/i18n.js'));
const guard = vi.hoisted(() => ({
  leave: vi.fn<(proceed: () => void, stay?: () => void) => void>((proceed) => {
    proceed();
  }),
}));
vi.mock('#lib/ui/unsaved-guard.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#lib/ui/unsaved-guard.js')>()),
  leaveUnlessUnsaved: guard.leave,
}));

import RoomSettingsDialog from './RoomSettingsDialog.svelte';

const room: RoomListItemView = withCounts({
  room_id: '!room:example.org',
  canonical_alias: null,
  name: 'Restricted room',
  topic: null,
  topic_html: null,
  topic_preview: null,
  avatar_url: null,
  is_direct: false,
  direct_targets: [],
  group_members: [],
  join_rule: 'restricted',
  tags: [],
  state: 'joined',
  encrypted: null,
  is_tombstoned: false,
  call_participants: [],
  screen_sharers: [],
  room_kind: 'text',
  supports_knock: true,
  supports_restricted: true,
  supports_knock_restricted: true,
  can_manage_children: false,
  space_children: [],
  bridge: null,
  media_previews: null,
  unread: 0,
  notifying: 0,
  highlight: 0,
  marked_unread: false,
  latest_event: null,
});

function permissions(canChangeJoinRule: boolean): RoomPermissionsView {
  return {
    own_power_level: canChangeJoinRule ? 100 : 0,
    can_post: true,
    can_react: true,
    can_redact_own: true,
    can_redact_others: false,
    can_invite: false,
    can_kick: false,
    can_ban: false,
    can_change_settings: false,
    can_pin: false,
    can_change_join_rule: canChangeJoinRule,
    can_change_power_levels: false,
    can_manage_children: false,
  };
}

async function setup(
  canChangeJoinRule: boolean,
  hasSpaceParent = false,
  isSpace = false
): Promise<RenderResult<typeof RoomSettingsDialog>> {
  core.rpc.members.permissions.mockResolvedValue(permissions(canChangeJoinRule));
  core.rpc.members.powerLevels.mockResolvedValue({
    ban: 50,
    kick: 50,
    redact: 50,
    invite: 0,
    events_default: 0,
    state_default: 50,
    users_default: 0,
    events: {},
    users: {},
    notifications_room: 50,
  });
  core.rpc.room_state.event.mockResolvedValue(null);
  core.rpc.rooms.aliases.mockResolvedValue([]);
  core.rpc.rooms.directoryVisibility.mockResolvedValue(false);
  spaces.roomHasSpaceParent.mockResolvedValue(hasSpaceParent);
  const instance = render(RoomSettingsDialog, {
    props: {
      open: true,
      room: { ...room, room_kind: isSpace ? 'space' : 'text' },
      onOpenChange: () => {},
    },
  });
  await tick();
  await tick();
  return instance;
}

afterEach(() => {
  vi.clearAllMocks();
  guard.leave.mockImplementation((proceed) => {
    proceed();
  });
});

test('does not offer to replace an unsupported join rule without permission', async () => {
  await setup(false);

  expect(await screen.findByText('room.settingsBannerLabel')).toBeInTheDocument();
  expect(screen.queryByText(/room\.settingsJoinRuleUnsettable/)).not.toBeInTheDocument();
});

test('warns authorized users before replacing an unsupported join rule', async () => {
  await setup(true);

  expect(await screen.findByText(/room\.settingsJoinRuleUnsettable/)).toBeInTheDocument();
});

test('offers space-based rules to a room in a space', async () => {
  await setup(true, true);

  expect(
    await screen.findByRole('radio', { name: /room\.createJoinRuleRestricted/ })
  ).toBeInTheDocument();
  expect(
    screen.getByRole('radio', { name: /room\.settingsJoinRuleKnockRestricted/ })
  ).toBeInTheDocument();
  expect(screen.queryByText(/room\.settingsJoinRuleUnsettable/)).not.toBeInTheDocument();
});

test.each([false, true])('non-admins can inspect and copy data (space: %s)', async (isSpace) => {
  const avatarEvent = {
    type: 'm.room.avatar',
    state_key: '',
    content: { url: 'mxc://example.org/room-avatar' },
  };
  core.rpc.room_state.eventsRaw.mockImplementation(
    ({ event_type: type }: { event_type: string }) => {
      if (type === 'm.space.child') return Promise.reject(new Error('state unavailable'));
      return Promise.resolve(type === 'm.room.avatar' ? [avatarEvent] : []);
    }
  );
  const user = userEvent.setup();
  await setup(false, false, isSpace);
  const click = (label: string) =>
    user.click(screen.getByRole('button', { name: new RegExp(label.replace('.', '\\.')) }));

  await click('common.developerTools');
  expect(
    screen.getByRole('heading', {
      name: isSpace ? 'room.devSpaceDataTitle' : 'room.devRoomDataTitle',
    })
  ).toBeInTheDocument();
  expect(screen.queryByText(/room\.devSend/)).not.toBeInTheDocument();
  await click('room.devDataLoad');
  const field = await screen.findByRole('textbox', { name: 'room.devDataJson' });
  const data: unknown = JSON.parse((field as HTMLTextAreaElement).value);
  expect(field).toHaveAttribute('readonly');
  expect(data).toMatchObject({
    room: { room_id: room.room_id, room_kind: isSpace ? 'space' : 'text', avatar_url: null },
    cached_state: {
      'm.room.avatar': { events: [avatarEvent] },
      'm.space.child': { error: 'state unavailable' },
    },
  });
  expect(core.rpc.room_state.eventsRaw).toHaveBeenCalledWith({
    room_id: room.room_id,
    event_type: 'm.space.parent',
    state_key: null,
  });
  await click('room.devDataCopy');
  expect(await navigator.clipboard.readText()).toBe((field as HTMLTextAreaElement).value);
});

test('members who cannot edit packs still see the emoji section', async () => {
  await setup(false);

  expect(screen.getByRole('button', { name: /room\.settingsEmojis/ })).toBeInTheDocument();
});

test('switching section waits for the unsaved-changes answer', async () => {
  const held: (() => void)[] = [];
  guard.leave.mockImplementation((proceed) => {
    held.push(proceed);
  });
  const user = userEvent.setup();
  await setup(false);

  await user.click(screen.getByRole('button', { name: /common\.developerTools/ }));
  expect(held).toHaveLength(1);
  expect(screen.queryByText('room.devBrowserTitle')).toBeNull();

  held[0]();
  expect((await screen.findAllByText('room.devBrowserTitle')).length).toBeGreaterThan(0);
});

test('general settings wait for the space check, and fall back without it when it fails', async () => {
  let answer: (hasParent: boolean) => void = () => {};
  spaces.roomHasSpaceParent.mockReturnValueOnce(
    new Promise<boolean>((resolve) => {
      answer = resolve;
    })
  );
  const view = await setup(true);
  await tick();

  expect(screen.queryByText('room.settingsBannerLabel')).not.toBeInTheDocument();
  answer(true);
  expect(
    await screen.findByRole('radio', { name: /room\.createJoinRuleRestricted/ })
  ).toBeInTheDocument();
  expect(screen.getByText('room.settingsBannerLabel')).toBeInTheDocument();
  view.unmount();

  const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
  const failure = new Error('offline');
  spaces.roomHasSpaceParent.mockRejectedValueOnce(failure);
  render(RoomSettingsDialog, { props: { open: true, room, onOpenChange: () => {} } });

  expect(await screen.findByText(/room\.settingsJoinRuleUnsettable/)).toBeInTheDocument();
  expect(screen.queryByRole('radio', { name: /room\.createJoinRuleRestricted/ })).toBeNull();
  expect(debug).toHaveBeenCalledWith('[sable room] space parent check failed', failure);
  debug.mockRestore();
});

test('abbreviations wait for the room entries, and fall back to none when they fail', async () => {
  let answer: (entries: AbbreviationView[]) => void = () => {};
  core.rpc.room_state.abbreviations.mockReturnValueOnce(
    new Promise((resolve) => {
      answer = resolve;
    })
  );
  core.rpc.members.permissions.mockResolvedValue(permissions(false));
  const props = {
    open: true,
    room,
    initialSection: 'abbreviations',
    onOpenChange: () => {},
  } as const;
  const view = render(RoomSettingsDialog, { props });
  await tick();

  expect(screen.queryByText('room.abbreviationsEmpty')).not.toBeInTheDocument();
  answer([{ term: 'MSC', definition: 'Matrix Spec Change', cased: false, link: null }]);
  expect(await screen.findByText('MSC')).toBeInTheDocument();
  expect(screen.getByText('Matrix Spec Change')).toBeInTheDocument();
  view.unmount();

  const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
  const failure = new Error('offline');
  core.rpc.room_state.abbreviations.mockRejectedValueOnce(failure);
  render(RoomSettingsDialog, { props });

  expect(await screen.findByText('room.abbreviationsEmpty')).toBeInTheDocument();
  expect(debug).toHaveBeenCalledWith('[sable room] abbreviations unavailable', failure);
  debug.mockRestore();
});

test('an abbreviation saves its link and refuses one with an unsafe scheme', async () => {
  const user = userEvent.setup();
  core.rpc.room_state.abbreviations.mockResolvedValueOnce([]);
  core.rpc.members.permissions.mockResolvedValue(permissions(true));
  render(RoomSettingsDialog, {
    props: { open: true, room, initialSection: 'abbreviations', onOpenChange: () => {} },
  });

  await user.type(await screen.findByLabelText('room.abbreviationsTerm'), 'MSC');
  await user.type(screen.getByLabelText('room.abbreviationsDefinition'), 'Spec change');
  const link = screen.getByLabelText('room.abbreviationsLink');
  const add = screen.getByRole('button', { name: 'room.abbreviationsAdd' });
  await user.type(link, 'javascript:alert(1)');
  expect(screen.getByText('room.abbreviationsLinkInvalid')).toBeInTheDocument();
  expect(add).toBeDisabled();

  await user.clear(link);
  await user.type(link, 'https://spec.matrix.org');
  await user.click(add);

  expect(core.rpc.room_state.setAbbreviations).toHaveBeenCalledWith({
    room_id: room.room_id,
    entries: [
      { term: 'MSC', definition: 'Spec change', cased: false, link: 'https://spec.matrix.org/' },
    ],
  });
});

test('rules that keep acceptance after their text was removed open without unsaved changes', async () => {
  Object.assign(core.rpc.room_state, {
    ownRules: vi.fn().mockResolvedValue({ html: '', require_acceptance: true, delegate_to: null }),
  });
  core.rpc.members.permissions.mockResolvedValue(permissions(true));
  render(RoomSettingsDialog, {
    props: { open: true, room, initialSection: 'rules', onOpenChange: () => {} },
  });

  expect(await screen.findByRole('switch', { name: 'room.rulesRequire' })).not.toBeChecked();
  expect(screen.getByRole('button', { name: 'common.save' })).toBeDisabled();
  expect(screen.queryByText('common.unsavedChangesNotice')).toBeNull();
});
