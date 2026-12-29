// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';

import { userEvent } from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import type { PresenceView } from '#src/generated/protocol';

vi.mock('#lib/core/context.js');

import RoomHeader from './RoomHeader.svelte';

import TooltipProvider from '#lib/ui/primitives/TooltipProvider.svelte';

const members = [
  {
    user_id: '@bob:example.org',
    display_name: 'Bob',
    real_name: 'Bob',
    real_avatar_url: null,
    avatar_url: null,
    power_level: 0,
    membership: 'join' as const,
    member_ts: null,
    kicked: false,
    service: false,
  },
  {
    user_id: '@carol:example.org',
    display_name: 'Carol',
    real_name: 'Carol',
    real_avatar_url: null,
    avatar_url: null,
    power_level: 0,
    membership: 'join' as const,
    member_ts: null,
    kicked: false,
    service: false,
  },
];

function mountHeader(props: {
  isVoice: boolean;
  callParticipants: readonly string[];
  onToggleChat?: (() => void) | null;
  chatOpen?: boolean;
  searchOpen?: boolean;
  membersOpen?: boolean;
  joinRequests?: boolean;
  encrypted?: boolean | null;
  publicRoom?: boolean;
  presence?: PresenceView | null;
  phone?: boolean;
  backUnread?: number;
}) {
  return render(
    RoomHeader,
    {
      roomId: '!general:example.org',
      roomName: 'General',
      roomAvatar: null,
      members,
      onBack: () => {},
      onMembers: () => {},
      onSearch: () => {},
      ...props,
    },
    { wrapper: TooltipProvider }
  );
}

test('the members button marks new join requests', () => {
  mountHeader({ isVoice: false, callParticipants: [], joinRequests: true });

  const button = screen.getByRole('button', { name: 'Members, new join requests' });
  expect(button.querySelector('.request-dot')).toBeInTheDocument();
});

test('a voice room swaps the timeline in and out from the header', async () => {
  const user = userEvent.setup();
  let toggled = 0;
  mountHeader({
    isVoice: true,
    callParticipants: [],
    onToggleChat: () => {
      toggled += 1;
    },
  });

  await user.click(screen.getByRole('button', { name: 'Show chat' }));
  expect(toggled).toBe(1);
});

test('the header shows whether the room is end-to-end encrypted', () => {
  const { unmount } = mountHeader({ isVoice: false, callParticipants: [], encrypted: true });
  expect(
    screen.getByRole('img', { name: 'Messages in this room are end-to-end encrypted.' })
  ).toBeInTheDocument();
  unmount();

  mountHeader({ isVoice: false, callParticipants: [], encrypted: false });
  expect(
    screen.getByRole('img', { name: 'Messages in this room are not end-to-end encrypted.' })
  ).toBeInTheDocument();
});

test('the header claims nothing while encryption is unknown', () => {
  mountHeader({ isVoice: false, callParticipants: [], encrypted: null });

  expect(screen.queryByRole('img', { name: /end-to-end encrypted/ })).not.toBeInTheDocument();
});

test('the header does not flag a public room as unencrypted', () => {
  mountHeader({
    isVoice: false,
    callParticipants: [],
    encrypted: false,
    publicRoom: true,
  });

  expect(screen.queryByRole('img', { name: /end-to-end encrypted/ })).not.toBeInTheDocument();
});

test('the back button counts notifications waiting in other rooms', () => {
  mountHeader({ isVoice: false, callParticipants: [], backUnread: 3 });

  const back = screen.getByRole('button', { name: 'Back to rooms, 3 unread notifications' });
  expect(back.querySelector('.unread-badge')).toHaveTextContent('3');
});
