// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';

import { tick } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';

vi.mock('#lib/core/context.js');

vi.mock('#lib/rooms/room-list.svelte.js', () => ({
  useRoomList: () => ({ rooms: [] }),
}));

vi.mock('#lib/personas/personas.svelte.js', () => ({
  usePersonaStore: () => ({ personas: [], load: () => Promise.resolve() }),
}));

vi.mock('#lib/rooms/presence.svelte.js', async () => {
  const actual = await vi.importActual<typeof import('#lib/rooms/presence.svelte.js')>(
    '#lib/rooms/presence.svelte.js'
  );
  return { ...actual, usePresenceStore: () => ({ get: () => null, peek: () => null }) };
});

import { setPreference } from '#lib/settings/preferences.svelte.js';
import { previewWhitelistEntry } from '#lib/rooms/link-preview.js';

import TimelineItemHarness from './TimelineItemHarness.test.svelte';
import {
  core,
  user,
  press,
  resetTimelineItemTest,
  item,
  imageItem,
  replyItem,
} from './timeline-item-fixtures';
import { senderColor } from './timeline-format';
import { withRowFields } from './row-fixtures.js';
import { hideContent, setRevealState } from '../messages/revealed-redactions.svelte.js';
import { clearThreadRepliesCache } from '#lib/rooms/thread-replies.js';
import { openMenu } from './timeline-item-fixtures';
import { menuItem } from './timeline-item-fixtures';
import { within } from '@testing-library/svelte';
import { hover } from './timeline-item-fixtures';
import type { TimelineItemView } from '#src/generated/protocol';

afterEach(() => {
  clearThreadRepliesCache();
  resetTimelineItemTest();
  core.profile.mockReturnValue(null);
  vi.unstubAllGlobals();
  setPreference('urlPreviews', false);
  setPreference('readReceiptPlacement', 'message');
  setPreference('hideReadReceipts', false);
});

test('places a connected reply preview above the sender header', async () => {
  setPreference('replyPreviewStyle', 'connected');
  const onJumpToEvent = vi.fn();
  render(TimelineItemHarness, {
    props: {
      core,
      item: { item: replyItem(), collapsed: false, onJumpToEvent },
    },
  });
  await tick();

  const reply = document.querySelector<HTMLButtonElement>('.message-content > .reply-connected');
  const message = document.querySelector('.message');
  expect(reply).toBeInstanceOf(HTMLButtonElement);
  expect(message?.classList.contains('has-connected-reply')).toBe(true);
  expect(message?.querySelector(':scope > .message-avatar')).not.toBeNull();
  expect(reply?.nextElementSibling?.tagName).toBe('HEADER');
  const name = reply?.querySelector<HTMLElement>('.reply-name');
  expect(name?.style.color).toBe(senderColor('@bob:example.org'));
  expect(name?.textContent).toBe('Bob');
  await press(reply);
  expect(onJumpToEvent).toHaveBeenCalledWith('$original');
});

test.each(['connected', 'compact', 'expanded'] as const)(
  'marks a pinged reply target with an at sign in %s previews',
  async (replyPreviewStyle) => {
    setPreference('replyPreviewStyle', replyPreviewStyle);
    render(TimelineItemHarness, {
      props: {
        core,
        item: {
          item: replyItem(undefined, 'none', true),
          collapsed: false,
          currentUserId: '@alice:example.org',
        },
      },
    });
    await tick();

    expect(document.querySelector('.reply-preview .reply-name')?.textContent).toBe('@Bob');
  }
);

test('reads an emote as one sentence, with the name only in the action', async () => {
  render(TimelineItemHarness, {
    props: { core, item: { item: item(true), collapsed: false } },
  });
  await tick();

  expect(document.querySelector('.emote')?.textContent.replace(/\s+/g, ' ').trim()).toBe(
    '* Alice waves'
  );
  expect(document.querySelector('header .sender')).toBeNull();
  expect(document.querySelector('header time')).not.toBeNull();
});

test('the receipt dialog lists readers of later messages, not only the badge', async () => {
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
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
  const read = { ...item(false), read_by: [] };
  const instance = render(TimelineItemHarness, {
    props: {
      core,
      item: {
        item: read,
        collapsed: false,
        members,
        currentUserId: '@alice:example.org',
      },
      readers: ['@bob:example.org', '@carol:example.org'],
    },
  });
  await tick();

  expect(document.querySelector('.read-receipt-stack')).toBeNull();

  const message = document.querySelector('.message');
  if (!message) throw new Error('message was not rendered');
  await openMenu(message);
  await tick();

  await user.click(menuItem('Read receipts'));
  await tick();

  const dialog = within(await screen.findByRole('dialog'));
  const listed = dialog.getAllByRole('listitem').map((row) => row.textContent);
  expect(listed.some((row) => row.includes('Bob'))).toBe(true);
  expect(listed.some((row) => row.includes('Carol'))).toBe(true);

  instance.unmount();
});

test('an undecryptable message keeps its sender and avatar', async () => {
  render(TimelineItemHarness, {
    props: {
      core,
      item: {
        item: withRowFields({
          ...item(false),
          content: { kind: 'unable_to_decrypt', reason: 'unknown', session_id: null },
        }),
        collapsed: false,
        roomId: '!room:example.org',
      },
    },
  });
  await tick();

  expect(document.querySelector('header .sender')?.textContent).toBe('Alice');
  expect(document.querySelector('.message-avatar')).toBeInTheDocument();
  expect(document.querySelector('.message-main .undecryptable')).toBeInTheDocument();
});

test('strips a per-message-profile fallback from a thread summary', async () => {
  render(TimelineItemHarness, {
    props: {
      core,
      item: {
        item: {
          ...item(false),
          thread_root: '$root',
          thread_summary: {
            num_replies: 2,
            latest_event_id: '$reply',
            latest_timestamp: null,
            latest_sender: null,
            current_user_participated: null,
            latest_body: 'Josie: the latest reply',
            latest_fallback: null,
            latest_emotes: [],
          },
        },
        collapsed: false,
        onOpenThread: vi.fn(),
        threadPersona: {
          id: 'josie',
          display_name: 'Josie',
          avatar_url: null,
          pronouns: [],
          color_on_light: null,
          color_on_dark: null,
          has_fallback: true,
          biography: null,
          banner_url: null,
          is_animal: null,
          has_animal: null,
          animal_need: null,
        },
      },
    },
  });
  await tick();

  expect(document.querySelector('.thread-latest')?.textContent).toBe('the latest reply');
});

test('keeps a thread summary body without a fallback', async () => {
  render(TimelineItemHarness, {
    props: {
      core,
      item: {
        item: {
          ...item(false),
          thread_root: '$root',
          thread_summary: {
            num_replies: 2,
            latest_event_id: null,
            latest_timestamp: null,
            latest_sender: null,
            current_user_participated: null,
            latest_body: 'we shipped it: finally',
            latest_fallback: null,
            latest_emotes: [],
          },
        },
        collapsed: false,
        onOpenThread: vi.fn(),
      },
    },
  });
  await tick();

  expect(document.querySelector('.thread-latest')?.textContent).toBe('we shipped it: finally');
});

test('a deleted message keeps its sender, its time and its menu', async () => {
  render(TimelineItemHarness, {
    props: {
      core,
      item: {
        item: withRowFields({
          ...item(false),
          content: {
            kind: 'redacted',
            reason: null,
            redacted_by: null,
            redaction_id: null,
            pruned: false,
          },
        }),
        collapsed: false,
        roomId: '!room:example.org',
        onReply: () => undefined,
      },
    },
  });
  await tick();

  const message = document.querySelector('article.message');
  if (!message) throw new Error('the tombstone was not rendered as a message row');
  expect(document.querySelector('header .sender')?.textContent).toContain('Alice');
  expect(document.querySelector('.redacted')?.textContent.trim()).toBe('Message deleted');

  await hover(message);
  await tick();
  expect(document.querySelector('.message-actions')).not.toBeNull();
});

test('a moderator sees revealed content under the tombstone until it is hidden', async () => {
  const deleted = withRowFields({
    ...item(false),
    content: {
      kind: 'redacted',
      reason: null,
      redacted_by: null,
      redaction_id: null,
      pruned: false,
    },
    shared_by: null,
    redacted_on_ban: true,
  });
  render(TimelineItemHarness, {
    props: {
      core,
      item: { item: deleted, collapsed: false, roomId: '!room:example.org', canRedactOthers: true },
    },
  });
  const eventId = deleted.event_id ?? '';
  setRevealState('!room:example.org', eventId, {
    kind: 'shown',
    content: {
      kind: 'message',
      body: 'spam',
      html: 'spam',
      msgtype: 'text',
      edited: false,
      jumbo: null,
    },
  });
  await tick();

  expect(document.querySelector('.redacted')?.textContent.trim()).toBe('Message deleted');
  expect(screen.getByRole('button', { name: 'Hide content' })).toBeInTheDocument();
  expect(
    screen.getByRole('region', { name: 'Deleted content, shown only to you' })
  ).toHaveTextContent('spam');

  hideContent('!room:example.org', eventId);
  await tick();
  expect(document.querySelector('.revealed')).toBeNull();
});

test('a bridged attachment does not preview the link it came from', async () => {
  setPreference('urlPreviews', true);
  const base = imageItem();
  const media: TimelineItemView = {
    ...base,
    content: {
      ...(base.content as Extract<TimelineItemView['content'], { kind: 'image' }>),
      caption: 'https://example.org/source https://example.org/other',
      html: '<a href="https://example.org/source">source</a> <a href="https://example.org/other">other</a>',
      external_url: 'https://example.org/source',
    },
  };
  const instance = render(TimelineItemHarness, {
    props: { core, item: { item: media, collapsed: false, encrypted: false } },
  });
  await vi.waitFor(() => {
    expect(
      [...document.querySelectorAll<HTMLAnchorElement>('.link-preview > a.link-preview-text')].map(
        (link) => link.href
      )
    ).toEqual(['https://example.org/other']);
  });
  instance.unmount();
});

test('a message whose embeds were removed renders none, bundled or found', async () => {
  setPreference('urlPreviews', true);
  const message: TimelineItemView = withRowFields({
    ...item(false),
    content: {
      kind: 'message',
      body: 'https://example.org/one',
      html: '<a href="https://example.org/one">one</a>',
      msgtype: 'text',
      edited: true,
      jumbo: null,
    },
    bundled_link_previews: [
      {
        url: 'https://example.org/one',
        title: 'One',
        description: null,
        site_name: null,
        image: null,
        image_mime: null,
        image_width: null,
        image_height: null,
        video: null,
        theme_color: null,
        card: null,
        author_name: null,
        post: null,
      },
    ],
    link_previews_removed: true,
    shared_by: null,
    redacted_on_ban: null,
  });
  const instance = render(TimelineItemHarness, {
    props: { core, item: { item: message, collapsed: false, encrypted: false } },
  });
  await tick();

  expect(document.querySelector('.link-preview')).toBeNull();
  instance.unmount();
});

test('whitelist-only entries preview only the selected links', async () => {
  setPreference('urlPreviews', true);
  const message = {
    ...item(false),
    content: {
      kind: 'message' as const,
      body: 'https://example.org/allowed https://example.org/omitted',
      html: '<a href="https://example.org/allowed">allowed</a> <a href="https://example.org/omitted">omitted</a>',
      msgtype: 'text' as const,
      edited: false,
      jumbo: null,
    },
    bundled_link_previews: [previewWhitelistEntry('https://example.org/allowed')],
  };
  const instance = render(TimelineItemHarness, {
    props: { core, item: { item: message, collapsed: false, encrypted: false } },
  });
  await vi.waitFor(() => {
    expect(screen.getByRole('link', { name: 'https://example.org/allowed' })).toBeInTheDocument();
  });
  expect(document.querySelectorAll('.link-preview')).toHaveLength(1);
  expect(core.rpc.messages.urlPreview).not.toHaveBeenCalledWith(
    expect.objectContaining({ url: 'https://example.org/omitted' })
  );
  instance.unmount();
});

test.each(['image', 'emote'] as const)('renders bundled previews on %s messages', async (kind) => {
  setPreference('urlPreviews', true);
  const url = `https://example.org/bundled-${kind}`;
  const base = kind === 'image' ? imageItem() : item(false);
  const message = {
    ...base,
    content:
      base.content.kind === 'message'
        ? { ...base.content, msgtype: 'emote' as const }
        : base.content,
    bundled_link_previews: [{ ...previewWhitelistEntry(url), title: 'Bundled preview' }],
  };
  const instance = render(TimelineItemHarness, {
    props: { core, item: { item: message, collapsed: false, encrypted: true } },
  });
  await vi.waitFor(() => {
    expect(screen.getByRole('link', { name: 'Bundled preview' })).toHaveAttribute('href', url);
  });
  expect(core.rpc.messages.urlPreview).not.toHaveBeenCalledWith(expect.objectContaining({ url }));
  instance.unmount();
});

test('quotes a reply to a membership event as its timeline text', async () => {
  const target: TimelineItemView = withRowFields({
    ...item(false),
    id: 'member',
    event_id: '$original',
    content: {
      kind: 'membership',
      user_id: '@nex:example.org',
      change: 'left',
      display_name: 'nex',
      reason: null,
    },
  });
  const base = replyItem('');
  const reply: TimelineItemView = {
    ...base,
    in_reply_to: base.in_reply_to && { ...base.in_reply_to, body: null },
  };
  render(TimelineItemHarness, {
    props: {
      core,
      item: { item: reply, collapsed: false, events: { get: () => target } as never },
    },
  });
  await tick();

  expect(document.querySelector('.reply-body')?.textContent).toBe('nex left the room');
});

test('names who shared the key to a message from before the join', async () => {
  render(TimelineItemHarness, {
    props: {
      core,
      item: {
        item: { ...item(false), shared_by: { user_id: '@alice:example.org', name: 'Alice' } },
        collapsed: false,
      },
    },
  });
  await tick();

  await user.click(screen.getByRole('button', { name: 'Shared by Alice' }));
  expect(await screen.findByText(/Alice shared keys with you to unlock this message/)).toBeTruthy();
});
