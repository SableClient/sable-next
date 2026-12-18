import { expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

import type { RoomListItemView, RoomPermissionsView } from '#src/generated/protocol';

vi.mock('#lib/core/context.js', async () => {
  const mock = await import('#lib/core/__mocks__/context.js');
  return { useCoreClient: () => mock.core, provideCoreClient: vi.fn() };
});
vi.mock('#lib/platform/overlay-back.svelte.js', () => ({ holdOverlayBack: () => {} }));
vi.mock('#lib/rooms/presence.svelte.js', () => ({
  usePresenceStore: () => ({ get: () => null, peek: () => null }),
}));
vi.mock('#lib/rooms/room-list.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#lib/rooms/room-list.svelte.js')>()),
  useRoomList: () => ({ rooms: [], roomSpaces: () => undefined, labelFor: (id: string) => id }),
}));
import { core } from '#lib/core/__mocks__/context.js';
import { withCounts } from '#lib/rooms/summary-fixtures.js';
import RoomSettingsDialog from './RoomSettingsDialog.svelte';

const room: RoomListItemView = withCounts({
  room_id: '!room:example.org',
  canonical_alias: null,
  name: 'Phone room',
  topic: null,
  topic_html: null,
  topic_preview: null,
  avatar_url: null,
  is_direct: false,
  direct_targets: [],
  group_members: [],
  join_rule: 'public',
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

const SECTIONS = [
  'General',
  'Members',
  'Permissions',
  'Abbreviations',
  'Your look',
  'Emojis & stickers',
  'Developer tools',
];

test.each(SECTIONS)('the %s settings fit a phone width', async (section) => {
  await page.viewport(412, 915);
  Object.assign(core.rpc.members, {
    permissions: vi.fn().mockResolvedValue({
      own_power_level: 100,
      can_post: true,
      can_react: true,
      can_redact_own: true,
      can_redact_others: true,
      can_invite: true,
      can_kick: true,
      can_ban: true,
      can_change_settings: true,
      can_pin: true,
      can_change_join_rule: true,
      can_change_power_levels: true,
      can_manage_children: true,
    } satisfies RoomPermissionsView),
    list: vi.fn().mockResolvedValue([]),
    powerLevelTags: vi.fn().mockResolvedValue({}),
  });
  Object.assign(core.rpc.room_state, { eventsRaw: vi.fn().mockResolvedValue([]) });
  Object.assign(core.rpc.rooms, {
    aliases: vi.fn().mockResolvedValue([]),
    directoryVisibility: vi.fn().mockResolvedValue(false),
  });
  const screen = await render(RoomSettingsDialog, {
    open: true,
    room,
    onOpenChange: () => {},
  });
  const dialog = screen.getByRole('dialog').first();
  await expect.element(dialog).toBeVisible();

  await screen.getByRole('button', { name: section, exact: true }).click();
  await expect.element(screen.getByRole('button', { name: 'Back', exact: true })).toBeVisible();

  const root = document.querySelector<HTMLElement>('.dialog-content-settings');
  if (!root) throw new Error('the settings dialog is not rendered');
  await expect
    .poll(() =>
      [...root.querySelectorAll('*')]
        .filter((node) => !node.closest('.screen-reader-only'))
        .filter((node) => node.scrollWidth > root.clientWidth + 1)
        .map((node) => `${node.tagName}.${node.className} ${node.scrollWidth}/${root.clientWidth}`)
        .slice(0, 4)
    )
    .toEqual([]);
});
