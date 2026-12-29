// @vitest-environment happy-dom

import { render } from '@testing-library/svelte';

import { afterEach, expect, test, vi } from 'vitest';

vi.mock('#lib/core/context.js');

import { core } from '#lib/core/__mocks__/context.js';

import type { TimelineItemView } from '#src/generated/protocol';

import StateEventText from './StateEventText.svelte';
import { withRowFields } from '#lib/features/room/timeline/row-fixtures.js';

afterEach(() => {
  core.profile.mockReset();
  core.profile.mockReturnValue(null);
});

function membership(change: 'left' | 'joined', userId: string, name: string): TimelineItemView {
  return withRowFields({
    id: 'state',
    event_id: '$state',
    transaction_id: null,
    send_state: null,
    sender: userId,
    sender_name: name,
    sender_avatar: null,
    per_message_profile: null,
    bundled_link_previews: [],
    link_previews_removed: null,
    shared_by: null,
    redacted_on_ban: null,
    timestamp: 0,
    is_own: false,
    mention: 'none',
    forwarded: null,
    forum_title: null,
    shield: null,
    read_by: [],
    read_timestamps: {},
    reactions: [],
    thread_root: null,
    thread_summary: null,
    in_reply_to: null,
    content: {
      kind: 'membership',
      change,
      user_id: userId,
      display_name: name,
      reason: null,
    },
  });
}

test.each([
  [{ kind: 'call_invite' }, 'Alice sent a call invitation'],
  [{ kind: 'verification_request' }, 'Alice requested verification'],
  [{ kind: 'cute', cute_type: 'hug', body: '🤗' }, 'Alice sent a hug 🤗'],
  [{ kind: 'cute', cute_type: 'googly_eyes', body: '👀' }, 'Alice sent googly eyes 👀'],
  [{ kind: 'cute', cute_type: 'unknown', body: '✨' }, 'Alice sent ✨'],
  [{ kind: 'malformed', event_type: 'm.room.message' }, 'Could not read event: m.room.message'],
] satisfies [TimelineItemView['content'], string][])(
  'renders the event notice for %j',
  (content, expected) => {
    const item = { ...membership('joined', '@alice:example.org', 'Alice'), content };
    const { container } = render(StateEventText, { item });
    expect(container).toHaveTextContent(expected);
  }
);
