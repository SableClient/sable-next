// @vitest-environment happy-dom

import { render, screen, within } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { tick } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';

import type { MemberView, TimelineItemView } from '#src/generated/protocol';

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
import { previewWhitelistEntry } from '../media/link-preview.js';

import TimelineItemHarness from './TimelineItemHarness.test.svelte';
import {
  core,
  user,
  press,
  openMenu,
  hover,
  menuItem,
  resetTimelineItemTest,
  item,
  imageItem,
  replyItem,
} from './timeline-item-fixtures';
import { senderColor } from './timeline-format';
import { withRowFields } from './row-fixtures.js';
import { hideContent, setRevealState } from '../messages/revealed-redactions.svelte.js';
import { clearThreadRepliesCache } from '#lib/rooms/thread-replies.js';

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
  'separates reply names from bodies in %s previews',
  async (replyPreviewStyle) => {
    setPreference('replyPreviewStyle', replyPreviewStyle);
    render(TimelineItemHarness, {
      props: { core, item: { item: replyItem(), collapsed: false } },
    });
    await tick();

    const copy = document.querySelector('.reply-preview .reply-copy');
    expect(copy?.querySelector('.reply-name + .reply-body')).toBeInstanceOf(HTMLElement);
  }
);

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

test('leaves an unpinged reply target without an at sign', async () => {
  setPreference('replyPreviewStyle', 'connected');
  render(TimelineItemHarness, {
    props: {
      core,
      item: {
        item: replyItem(undefined, 'silent', false),
        collapsed: false,
        currentUserId: '@alice:example.org',
      },
    },
  });
  await tick();

  expect(document.querySelector('.reply-preview .reply-name')?.textContent).toBe('Bob');
});

test('switches between compact and expanded reply cards', async () => {
  setPreference('replyPreviewStyle', 'compact');
  render(TimelineItemHarness, {
    props: { core, item: { item: replyItem(), collapsed: false } },
  });
  await tick();

  expect(document.querySelector('.message-main > .reply-compact .reply-icon')).not.toBeNull();

  setPreference('replyPreviewStyle', 'expanded');
  await tick();
  const expanded = document.querySelector('.message-main > .reply-expanded');
  expect(expanded?.textContent).toContain('Bob');
  expect(expanded?.textContent).toContain('A reply with enough text');
});

test('renders placeholders through the standard message layout', async () => {
  render(TimelineItemHarness, {
    props: {
      core,
      item: {
        item: item(false),
        collapsed: false,
        placeholder: true,
        placeholderCharacters: 24,
      },
    },
  });
  await tick();

  const message = document.querySelector('.message.placeholder-message');
  expect(message).toBeInstanceOf(HTMLElement);
  expect(message?.querySelector('.avatar-root.message-avatar')).toBeInstanceOf(HTMLElement);
  expect(
    message?.querySelector<HTMLElement>('.message-content .formatted-body .placeholder-copy')
      ?.textContent
  ).toBe('x'.repeat(24));
  expect(message?.getAttribute('aria-hidden')).toBe('true');
});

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

test('badges a message with its own readers, and only in that placement', async () => {
  const read = { ...item(false), read_by: ['@alice:example.org', '@bob:example.org'] };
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
  ];
  render(TimelineItemHarness, {
    props: {
      core,
      item: { item: read, collapsed: false, members, currentUserId: '@alice:example.org' },
    },
  });
  await tick();

  const badge = document.querySelector('.read-receipt-stack');
  expect(badge?.querySelector('[aria-label="Bob"]')).not.toBeNull();

  setPreference('readReceiptPlacement', 'room');
  await tick();
  expect(document.querySelector('.read-receipt-stack')).toBeNull();

  setPreference('readReceiptPlacement', 'message');
  await tick();
  setPreference('hideReadReceipts', true);
  await tick();
  expect(document.querySelector('.read-receipt-stack')).toBeNull();
});

test('a deleted message keeps its receipts on the tombstone line', async () => {
  const deleted = withRowFields({
    ...item(false),
    content: {
      kind: 'redacted',
      reason: null,
      redacted_by: null,
      redaction_id: null,
      pruned: false,
    } as const,
    read_by: ['@bob:example.org'],
  });
  render(TimelineItemHarness, {
    props: { core, item: { item: deleted, collapsed: true, currentUserId: '@alice:example.org' } },
  });
  await tick();

  expect(document.querySelector('.has-receipts .redacted')).not.toBeNull();
  expect(document.querySelector('.has-receipts .read-receipt-stack')).not.toBeNull();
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

test('keeps the sender header for an ordinary message', async () => {
  render(TimelineItemHarness, {
    props: { core, item: { item: item(false), collapsed: false } },
  });
  await tick();

  expect(document.querySelector('header .sender')?.textContent).toBe('Alice');
  expect(document.querySelector('.emote')).toBeNull();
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

test('a custom emote in a thread summary shows as its image', async () => {
  render(TimelineItemHarness, {
    props: {
      core,
      item: {
        item: {
          ...item(false),
          thread_root: '$root',
          thread_summary: {
            num_replies: 1,
            latest_event_id: null,
            latest_timestamp: null,
            latest_sender: null,
            current_user_participated: null,
            latest_body: 'hi :blob:',
            latest_fallback: null,
            latest_emotes: [{ alt: ':blob:', source: 'mxc://example.org/blob', offset: 3 }],
          },
        },
        collapsed: false,
        onOpenThread: vi.fn(),
      },
    },
  });
  await tick();

  expect(document.querySelector('.thread-latest')?.textContent.trim()).toBe('hi');
  expect(document.querySelector('.thread-latest .preview-emote')).toBeInTheDocument();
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

test('names a verification request as the latest thread reply', async () => {
  render(TimelineItemHarness, {
    props: {
      core,
      item: {
        item: {
          ...item(false),
          thread_root: '$root',
          thread_summary: {
            num_replies: 1,
            latest_event_id: '$reply',
            latest_timestamp: null,
            latest_sender: null,
            current_user_participated: null,
            latest_body: null,
            latest_fallback: { kind: 'verification_request' },
            latest_emotes: [],
          },
        },
        collapsed: false,
        onOpenThread: vi.fn(),
      },
    },
  });
  await tick();

  expect(document.querySelector('.thread-latest')?.textContent).toBe('Requested verification');
});

test('drops the right-hand side of a bubble when own alignment is off', async () => {
  const own = { ...item(false), is_own: true };
  for (const [alignOwn, expected] of [
    [true, true],
    [false, false],
  ] as const) {
    const instance = render(TimelineItemHarness, {
      props: {
        core,
        item: { item: own, collapsed: false, layout: 'bubble', alignOwn },
      },
    });
    await tick();

    expect(document.querySelector('.message.own')?.classList.contains('align-own')).toBe(expected);

    instance.unmount();
  }
});

test('wraps non-text messages in a bubble in bubble layout', async () => {
  render(TimelineItemHarness, {
    props: {
      core,
      item: {
        item: imageItem('A caption'),
        collapsed: false,
        layout: 'bubble',
      },
    },
  });
  await tick();

  expect(document.querySelector('.message.layout-bubble .content-bubble')).toBeInstanceOf(
    HTMLElement
  );
});

test('uses the sender profile name color in every message layout', async () => {
  core.profile.mockReturnValue({
    name_color_light: '#2f5a1f',
    name_color_dark: '#9fd07c',
  });
  render(TimelineItemHarness, {
    props: { core, item: { item: item(false), collapsed: false } },
  });
  await vi.waitFor(() => {
    expect(document.querySelector('.sender')?.classList.contains('tinted')).toBe(true);
  });
  expect(
    document.querySelector<HTMLElement>('.message')?.style.getPropertyValue('--name-color-on-light')
  ).toBe('#2f5a1f');
  expect(
    document.querySelector<HTMLElement>('.message')?.style.getPropertyValue('--name-color-on-dark')
  ).toBe('#9fd07c');
});

test('exposes the default sender colour on the whole message for themes', async () => {
  core.profile.mockReturnValue({ name_color_light: null, name_color_dark: null });
  render(TimelineItemHarness, { props: { core, item: { item: item(false), collapsed: false } } });
  await tick();

  const message = document.querySelector<HTMLElement>('.message');
  expect(message?.style.getPropertyValue('--sender-name-color')).not.toBe('');
});

test('falls back to the role colour when the sender profile has none', async () => {
  core.profile.mockReturnValue({ name_color_light: null, name_color_dark: null });
  render(TimelineItemHarness, {
    props: {
      core,
      item: { item: item(false), collapsed: false },
      roles: { '@alice:example.org': { icon: null, name: null, color: '#c04040' } },
    },
  });
  await tick();

  const message = document.querySelector<HTMLElement>('.message');
  expect(document.querySelector('.sender')?.classList.contains('tinted')).toBe(true);
  expect(message?.style.getPropertyValue('--name-color-on-light')).toBe('#b8383a');
  expect(message?.style.getPropertyValue('--name-color-on-dark')).toBe('#ee6a65');
});

test.each(['connected', 'compact', 'expanded'] as const)(
  'colours a %s reply name from the replied-to sender profile',
  async (replyPreviewStyle) => {
    setPreference('replyPreviewStyle', replyPreviewStyle);
    core.profile.mockImplementation((userId: string) =>
      userId === '@bob:example.org'
        ? { name_color_light: '#2244aa', name_color_dark: '#88aaff' }
        : { name_color_light: null, name_color_dark: null }
    );
    render(TimelineItemHarness, {
      props: { core, item: { item: replyItem(), collapsed: false } },
    });
    await vi.waitFor(() => {
      expect(
        document.querySelector('.reply-preview .reply-name')?.classList.contains('tinted')
      ).toBe(true);
    });
    const name = document.querySelector<HTMLElement>('.reply-preview .reply-name');
    expect(name?.style.getPropertyValue('--name-color-on-light')).toBe('#2244aa');
    expect(name?.style.getPropertyValue('--name-color-on-dark')).toBe('#88aaff');
    expect(core.profile).toHaveBeenCalledWith('@bob:example.org');
  }
);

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

test('a deleted message that cannot be shown says why next to its toggle', async () => {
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
  setRevealState('!room:example.org', deleted.event_id ?? '', {
    kind: 'failed',
    message: 'Your homeserver has already erased this message.',
  });
  await tick();

  expect(screen.getByRole('status')).toHaveTextContent('already erased');
  expect(screen.getByRole('button', { name: 'View content' })).toBeInTheDocument();
  hideContent('!room:example.org', deleted.event_id ?? '');
});

test('a message the core sized as jumbo reads at that size', async () => {
  const html = '<img alt="rotate" height="32" src="mxc://example.org/rotate" title="rotate"> ';
  const emoteItem = withRowFields({
    ...item(false),
    content: {
      kind: 'message' as const,
      body: ':rotate:',
      html,
      msgtype: 'text',
      edited: false,
      jumbo: 1,
    },
  });
  render(TimelineItemHarness, {
    props: { core, item: { item: emoteItem, collapsed: false, onReply: vi.fn() } },
  });
  await tick();

  expect(document.querySelector('.jumbo-1')).not.toBeNull();
});

test('renders a link preview for every link in a message', async () => {
  setPreference('urlPreviews', true);
  const message: TimelineItemView = withRowFields({
    ...item(false),
    content: {
      kind: 'message',
      body: 'https://example.org/one https://example.org/two',
      html: '<a href="https://example.org/one">one</a> <a href="https://example.org/two">two</a>',
      msgtype: 'text',
      edited: false,
      jumbo: null,
    },
  });
  const instance = render(TimelineItemHarness, {
    props: { core, item: { item: message, collapsed: false, encrypted: false } },
  });
  await vi.waitFor(() => {
    expect(
      [...document.querySelectorAll<HTMLAnchorElement>('.link-preview > a.link-preview-text')].map(
        (link) => link.href
      )
    ).toEqual(['https://example.org/one', 'https://example.org/two']);
  });
  instance.unmount();
});

test('an edited image shows the edited marker even without a caption', async () => {
  const base = imageItem();
  const media: TimelineItemView = {
    ...base,
    content: {
      ...(base.content as Extract<TimelineItemView['content'], { kind: 'image' }>),
      caption: null,
      html: null,
      edited: true,
    },
  };
  const instance = render(TimelineItemHarness, {
    props: { core, item: { item: media, collapsed: false, encrypted: false } },
  });
  await tick();

  expect(document.querySelector('.media-edited .edited')?.textContent.trim()).toBe('(edited)');
  instance.unmount();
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

test('compact layout shows the time alone and keeps the full date in its tooltip (#514)', async () => {
  const lastWeek = { ...item(false), timestamp: Date.now() - 7 * 24 * 60 * 60 * 1000 };
  render(TimelineItemHarness, {
    props: { core, item: { item: lastWeek, collapsed: false, layout: 'compact' } },
  });
  await tick();

  const time = document.querySelector('.compact-gutter time');
  expect(time?.textContent).toMatch(/^\d{1,2}:\d{2}/);
  if (!time) throw new Error('compact layout has no time');
  await userEvent.hover(time);
  await vi.waitFor(() => {
    expect(document.querySelector('[data-tooltip-content]')).toHaveTextContent(
      String(new Date(lastWeek.timestamp).getFullYear())
    );
  });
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

test('shows a defined thread card with participant avatars, latest sender, and timestamp', async () => {
  vi.stubGlobal('IntersectionObserver', undefined);
  const member = (user_id: string, display_name: string): MemberView => ({
    user_id,
    display_name,
    avatar_url: null,
    real_name: null,
    real_avatar_url: null,
    power_level: 0,
    membership: 'join',
    member_ts: null,
    kicked: false,
    service: false,
  });
  core.rpc.timeline.threadReplies.mockResolvedValueOnce([
    { event_id: '$r3', sender: '@bob:example.org', timestamp: 3 },
    { event_id: '$r2', sender: '@cara:example.org', timestamp: 2 },
    { event_id: '$r1', sender: '@dave:example.org', timestamp: 1 },
  ]);
  try {
    render(TimelineItemHarness, {
      props: {
        core,
        item: {
          roomId: '!room:example.org',
          members: [
            member('@alice:example.org', 'Alice'),
            member('@bob:example.org', 'Bob'),
            member('@cara:example.org', 'Cara'),
            member('@dave:example.org', 'Dave'),
          ],
          item: {
            ...item(false),
            event_id: '$root',
            thread_root: null,
            thread_summary: {
              num_replies: 4,
              latest_event_id: '$reply',
              latest_sender: '@bob:example.org',
              latest_timestamp: Date.now(),
              current_user_participated: null,
              latest_body: 'Ready to ship',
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

    expect(document.querySelector('.thread-count')?.textContent).toBe('4 replies');
    expect(document.querySelector('.thread-sender')?.textContent).toBe('Bob');
    expect(document.querySelector('.thread-latest')?.textContent).toBe('Ready to ship');
    expect(document.querySelector('.thread-time')?.textContent.trim()).not.toBe('');
    await vi.waitFor(() => {
      expect(document.querySelectorAll('.thread-participants .thread-face')).toHaveLength(3);
    });
    expect(document.querySelector('.thread-overflow')?.textContent).toBe('+1');
  } finally {
    vi.unstubAllGlobals();
  }
});
