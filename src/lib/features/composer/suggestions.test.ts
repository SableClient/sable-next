import type { ImagePackView, MemberView, RoomListItemView } from '#src/generated/protocol';
import { expect, test } from 'vitest';

import { parseRuntimeConfig } from '#lib/config/runtime-config.js';
import { configuration } from '#lib/deployment/configuration.svelte.js';
import { roomSpaces } from '#lib/model/model.js';
import { preferences, setPreference } from '#lib/settings/preferences.svelte.js';

import { memberView } from '#lib/test-support/room-views.js';

import type { AutocompleteQuery } from './autocomplete';
import { parseBotCommand } from './bot-commands';
import { rememberSuggestion } from './suggestion-usage';
import { suggestionsFor, type PackEmote } from './suggestions';

function member(userId: string, displayName: string | null): MemberView {
  return memberView({ user_id: userId, display_name: displayName, real_name: displayName });
}

function emote(shortcode: string, name = 'Pack'): PackEmote {
  return {
    shortcode,
    url: `mxc://example.org/${shortcode}`,
    body: null,
    usage: ['emoticon'],
    info: null,
    source_pack: null,
    pack: { id: name, name } as ImagePackView,
  };
}

function mentionQuery(text: string): AutocompleteQuery {
  return { sigil: '@', query: text, start: 0, end: text.length + 1 };
}

function emoteQuery(text: string): AutocompleteQuery {
  return { sigil: ':', query: text, start: 0, end: text.length + 1 };
}

function roomQuery(text: string): AutocompleteQuery {
  return { sigil: '#', query: text, start: 0, end: text.length + 1 };
}

function commandQuery(text: string): AutocompleteQuery {
  return { sigil: '/', query: text, start: 0, end: text.length + 1 };
}

function room(
  room_id: string,
  name: string,
  canonical_alias: string | null = null
): RoomListItemView {
  return {
    room_id,
    name,
    canonical_alias,
    avatar_url: null,
    display_name: name,
    state: 'joined',
  } as RoomListItemView;
}

test('a member matches on display name or localpart, never on the homeserver', () => {
  const members = [
    member('@one:example.org', 'Member One'),
    member('@zed:member.example', 'Zed'),
    member('@member:other.example', null),
  ];

  expect(suggestionsFor(mentionQuery('member'), members, [], []).map((item) => item.id)).toEqual([
    '@member:other.example',
    '@one:example.org',
  ]);
});

test('a nickname is matched and listed, and the real name is what gets inserted', () => {
  const members = [
    { ...member('@rob:example.org', 'Bobby'), real_name: 'Rob' },
    member('@ann:example.org', 'Ann'),
  ];

  const [match] = suggestionsFor(mentionQuery('bob'), members, [], []);

  expect(match).toMatchObject({ id: '@rob:example.org', label: '@Bobby', insert: '@Rob' });
});

test('prefix matches come before contained ones, then alphabetical', () => {
  const members = [
    member('@c:example.org', 'Zoe Anders'),
    member('@a:example.org', 'Anders Bo'),
    member('@b:example.org', 'Ana Diaz'),
  ];

  expect(suggestionsFor(mentionQuery('an'), members, [], []).map((item) => item.label)).toEqual([
    '@Ana Diaz',
    '@Anders Bo',
    '@Zoe Anders',
  ]);
});

test('a member without a display name falls back to the user id', () => {
  const suggestions = suggestionsFor(
    mentionQuery('one'),
    [member('@one:example.org', null)],
    [],
    []
  );

  expect(suggestions.map((item) => item.insert)).toEqual(['@one:example.org']);
});

test('at most eight suggestions reach the panel', () => {
  const members = Array.from({ length: 20 }, (_, index) =>
    member(`@member${String(index)}:example.org`, `Member ${String(index)}`)
  );

  expect(suggestionsFor(mentionQuery('member'), members, [], [])).toHaveLength(8);
});

test('an exact pack match is not crowded out by native emoji', () => {
  const suggestions = suggestionsFor(emoteQuery('wave'), [], [emote('unwave'), emote('wave')], []);

  expect(suggestions.map((item) => item.id)).toContain('pack:wave mxc://example.org/wave');
});

test('a shortcode shared by different pack images lists each with its pack', () => {
  const suggestions = suggestionsFor(
    emoteQuery('wave'),
    [],
    [
      emote('wave', 'Cats'),
      emote('wave', 'Copy'),
      { ...emote('wave', 'Dogs'), url: 'mxc://example.org/dog-wave' },
    ],
    []
  );

  expect(suggestions.filter((suggestion) => suggestion.label === ':wave:')).toEqual([
    expect.objectContaining({ imageUrl: 'mxc://example.org/wave', detail: 'Cats' }),
    expect.objectContaining({ imageUrl: 'mxc://example.org/dog-wave', detail: 'Dogs' }),
  ]);
});

test('a shortcode with no pack match still finds a native emoji', () => {
  const suggestions = suggestionsFor(emoteQuery('joy'), [], [], []);

  expect(suggestions[0]?.insert).toBe('😂');
  expect(suggestions[0]?.detail).toBe(':joy:');
});

test('emote matching ignores underscores in the shortcode and the query', () => {
  const packs = suggestionsFor(emoteQuery('neofoxbox'), [], [emote('neofox_box')], []);
  const native = suggestionsFor(emoteQuery('hearteyes'), [], [], []);

  expect(packs[0]?.label).toBe(':neofox_box:');
  expect(native[0]?.detail).toBe(':heart_eyes:');
});

test('no query means no suggestions', () => {
  expect(suggestionsFor(null, [member('@one:example.org', 'One')], [emote('wave')], [])).toEqual(
    []
  );
});

test('slash commands are filtered by their name', () => {
  expect(suggestionsFor(commandQuery('me'), [], [], []).map((item) => item.id)).toEqual([
    'me',
    'rainbowme',
    'roomname',
  ]);
});

test('a bare slash lists the GIF command', () => {
  const ids = suggestionsFor(commandQuery(''), [], [], []).map((item) => item.id);
  expect(ids).toContain('gif');
});

test('developer commands are offered only with developer tools on', () => {
  const ids = () => suggestionsFor(commandQuery('raw'), [], [], []).map((item) => item.id);
  const developerTools = preferences.developerTools;
  try {
    setPreference('developerTools', false);
    expect(ids()).toEqual([]);
    const bot = parseBotCommand({
      sender: '@bot:example.org',
      sender_name: null,
      sender_avatar: null,
      content: { command: 'raw' },
    });
    expect(
      suggestionsFor(commandQuery('raw'), [], [], [], undefined, null, null, bot ? [bot] : [])
    ).toEqual([]);
    setPreference('developerTools', true);
    expect(ids()).toEqual(expect.arrayContaining(['raw', 'rawmsg', 'rawacc']));
  } finally {
    setPreference('developerTools', developerTools);
  }
});

test('/bugreport is only offered where a problem can be reported', () => {
  const ids = () => suggestionsFor(commandQuery('bugrep'), [], [], []).map((item) => item.id);
  const account = configuration.account;
  expect(ids()).toEqual(['bugreport']);
  configuration.account = parseRuntimeConfig({ hideCommunityLinks: true });
  try {
    expect(ids()).toEqual([]);
  } finally {
    configuration.account = account;
  }
});

test('rooms match their name or alias and insert a # label', () => {
  const suggestions = suggestionsFor(
    roomQuery('gen'),
    [],
    [],
    [
      room('!one:example.org', 'General', '#general:example.org'),
      room('!two:example.org', 'Off topic'),
    ]
  );

  expect(suggestions).toEqual([
    expect.objectContaining({
      id: '#general:example.org',
      insert: '#General',
      label: '#General',
      detail: '#general:example.org',
    }),
  ]);
});

test('rooms with the same name show the space they are in', () => {
  const space = {
    ...room('!space:example.org', 'Community'),
    room_kind: 'space',
    state: 'joined',
    is_tombstoned: false,
    space_children: [
      {
        room_id: '!one:example.org',
        via: [],
        order: null,
        origin_server_ts: 1,
        suggested: false,
        private: false,
      },
    ],
  } as RoomListItemView;

  const rooms = [space, room('!one:example.org', 'General'), room('!two:example.org', 'General')];
  const spaces = new Map(roomSpaces(rooms).map((entry) => [entry.room_id, entry]));
  const suggestions = suggestionsFor(
    roomQuery('gen'),
    [],
    [],
    rooms,
    undefined,
    null,
    null,
    [],
    (roomId) => spaces.get(roomId)
  );

  expect(suggestions.map((item) => item.detail)).toEqual(['Community', null]);
});

test('a room name that already starts with # keeps a single #', () => {
  const [suggestion] = suggestionsFor(
    roomQuery('gen'),
    [],
    [],
    [room('!one:example.org', '#General')]
  );

  expect(suggestion.label).toBe('#General');
});

test('room matching ignores whitespace in the query and name', () => {
  const rooms = [
    room('!dev:example.org', 'Sable Dev'),
    room('!support:example.org', 'Sable Support'),
  ];
  for (const query of ['sabledev', 'Sable  Dev', 'sable de', 'sable\u00a0dev', 'dev']) {
    expect(suggestionsFor(roomQuery(query), [], [], rooms).map((item) => item.id)).toEqual([
      '!dev:example.org',
    ]);
  }
});

test('room aliases still match when the query contains spaces', () => {
  expect(
    suggestionsFor(
      roomQuery('dev team'),
      [],
      [],
      [room('!one:example.org', 'Engineering', '#devteam:example.org')]
    )
  ).toEqual([expect.objectContaining({ id: '#devteam:example.org', label: '#Engineering' })]);
});

test('room prefixes are ranked after ignoring whitespace, before contained matches', () => {
  expect(
    suggestionsFor(
      roomQuery('sable de'),
      [],
      [],
      [
        room('!other:example.org', 'A Sable Dev'),
        room('!dev:example.org', 'Sable Dev'),
        room('!design:example.org', 'Sable Design'),
        room('!support:example.org', 'Sable Support'),
      ]
    ).map((item) => item.label)
  ).toEqual(['#Sable Design', '#Sable Dev', '#A Sable Dev']);
});

test('a whitespace-only room query offers no suggestions', () => {
  expect(suggestionsFor(roomQuery('  '), [], [], [room('!one:example.org', 'General')])).toEqual(
    []
  );
});

test('@room is offered while the needle still prefixes it', () => {
  const members = [member('@rob:example.org', 'Rob')];

  expect(suggestionsFor(mentionQuery('ro'), members, [], []).map((item) => item.id)).toEqual([
    '@room',
    '@rob:example.org',
  ]);
  expect(suggestionsFor(mentionQuery('rob'), members, [], []).map((item) => item.id)).toEqual([
    '@rob:example.org',
  ]);
});

test('a translator passed in is what renders the command descriptions', () => {
  const [suggestion] = suggestionsFor(commandQuery('me'), [], [], [], (key) => `translated:${key}`);

  expect(suggestion.detail).toBe('translated:composer.slash.me.description');
});

test('a room without an alias is only suggested once joined', () => {
  const rooms = [
    { ...room('!invited', 'General'), state: 'invited' as const },
    { ...room('!public', 'General two', '#general:example.org'), state: 'invited' as const },
  ];

  expect(suggestionsFor(roomQuery('gen'), [], [], rooms).map((item) => item.id)).toEqual([
    '#general:example.org',
  ]);
});

test('two rooms claiming one alias are suggested once', () => {
  const rooms = [
    room('!joined:example.org', 'General', '#general:example.org'),
    room('!invite:example.org', 'General', '#general:example.org'),
  ];

  expect(suggestionsFor(roomQuery('gen'), [], [], rooms).map((item) => item.id)).toEqual([
    '#general:example.org',
  ]);
});

test('a bot command is offered under its bot, and never over a built-in of the same name', () => {
  const bots = [
    {
      sender: '@bot:example.org',
      sender_name: 'Moderation',
      sender_avatar: 'mxc://example.org/bot',
      content: {
        command: 'warn',
        aliases: ['caution'],
        description: { 'm.text': [{ body: 'Warn a user' }] },
      },
    },
    {
      sender: '@bot:example.org',
      sender_name: 'Moderation',
      sender_avatar: null,
      content: { command: 'me' },
    },
  ]
    .map((view) => parseBotCommand(view))
    .filter((command) => command !== null);

  expect(suggestionsFor(commandQuery('cau'), [], [], [], undefined, null, null, bots)).toEqual([
    {
      id: 'bot:@bot:example.org warn',
      insert: '/warn',
      label: '/warn',
      detail: 'Moderation · Warn a user',
      avatarUrl: 'mxc://example.org/bot',
    },
  ]);
  expect(
    suggestionsFor(commandQuery('me'), [], [], [], undefined, null, null, bots).filter((item) =>
      item.id.startsWith('bot:')
    )
  ).toEqual([]);
});

test('a frequently accepted suggestion comes first, and unicode precedes custom emoji', () => {
  rememberSuggestion('emoji:🥺');
  rememberSuggestion('emoji:🥺');
  const ids = suggestionsFor(emoteQuery('plead'), [], [emote('pleading')], []).map(
    (item) => item.id
  );
  expect(ids[0]).toBe('emoji:🥺');
  expect(ids.indexOf('pack:pleading mxc://example.org/pleading')).toBeGreaterThan(
    ids.indexOf('emoji:🥺')
  );
});

test('a fully typed shortcode outranks a more used emoji', () => {
  rememberSuggestion('emoji:😃');
  rememberSuggestion('emoji:😃');
  const ids = suggestionsFor(emoteQuery('smile'), [], [], []).map((item) => item.id);
  expect(ids[0]).toBe('emoji:😄');
});
