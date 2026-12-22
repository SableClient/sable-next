// @vitest-environment happy-dom

import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { CoreEvent, NotificationView, RoomListItemView } from '#src/generated/protocol';

const mocks = vi.hoisted(() => ({
  retire: vi.fn().mockResolvedValue(undefined),
  retireRead: vi.fn().mockResolvedValue(undefined),
  setReadRoom: vi.fn().mockResolvedValue(undefined),
  ackWebPusher: vi.fn().mockResolvedValue(undefined),
  watchNativePushMessages: vi.fn().mockResolvedValue(() => {}),
  sound: vi.fn().mockResolvedValue(undefined),
  faviconUrl: vi.fn<() => string | null>(() => null),
}));

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => false }));
vi.mock('#lib/platform/native-notifications.js', () => ({
  watchNativePushMessages: mocks.watchNativePushMessages,
}));
vi.mock('./retire', () => ({
  retireRoomAlerts: mocks.retire,
  retireReadAlerts: mocks.retireRead,
  UNLISTED_GRACE_MS: 60_000,
}));
vi.mock('#lib/deployment/brand.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#lib/deployment/brand.js')>()),
  faviconUrl: mocks.faviconUrl,
}));
vi.mock('./sound', () => ({ playNotificationSound: mocks.sound }));

import type { CoreClient } from '#lib/core/client.svelte.js';

import { NotificationCenter } from './notifications.svelte';
import { preferences } from '#lib/settings/preferences.svelte.js';
import { withCounts } from '#lib/rooms/summary-fixtures.js';

beforeEach(() => {
  mocks.retire.mockClear();
  mocks.retireRead.mockClear();
  mocks.setReadRoom.mockClear();
  mocks.ackWebPusher.mockClear();
  mocks.watchNativePushMessages.mockClear();
  mocks.sound.mockClear();
  preferences.systemNotifications = false;
  preferences.notificationSounds = true;
  preferences.notifyOnce = true;
  preferences.clearNotificationsOnRead = true;
  preferences.inAppBanners = false;
  preferences.notificationChime = 'default';
  preferences.soundsNotificationVolume = 1;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function room(unread: number, roomId = '!room:example.org'): RoomListItemView {
  return withCounts({
    room_id: roomId,
    state: 'joined',
    unread,
    notifying: unread,
    highlight: 0,
    marked_unread: false,
    latest_event: null,
  } as RoomListItemView);
}

function center(
  open: (roomId: string, eventId: string | null) => void = () => {},
  subscribeEvents: (listener: (event: CoreEvent) => void) => () => void = () => () => {}
): NotificationCenter {
  const notifications = new NotificationCenter();
  notifications.start(
    {
      session: { account_id: 'a1', user_id: '@me:example.org' },
      rpc: {
        push: { ackWebPusher: mocks.ackWebPusher },
        session: { setReadRoom: mocks.setReadRoom },
      },
      subscribeEvents,
    } as unknown as CoreClient,
    open
  );
  return notifications;
}

test('calls post silent system banners even in the open room and close on cancellation or expiry', async () => {
  vi.useFakeTimers();
  const close = vi.fn();
  const show = vi.fn();
  class BrowserNotification extends EventTarget {
    static permission = 'granted';
    constructor(title: string, options: NotificationOptions) {
      super();
      show(title, options);
    }
    close = close;
  }
  vi.stubGlobal('Notification', BrowserNotification);
  preferences.systemNotifications = true;
  preferences.notificationContent = true;
  let emit!: (event: CoreEvent) => void;
  const notifications = center(
    () => {},
    (listener) => {
      emit = listener;
      return () => {};
    }
  );
  notifications.readRoom('!room:example.org');
  const incoming: CoreEvent = {
    type: 'incoming_call',
    room_id: '!room:example.org',
    notification_event_id: '$call',
    sender: '@bob:example.org',
    sender_name: 'Bob',
    room_name: 'Room',
    ring: true,
    has_video: false,
    expires_at_ms: Date.now() + 30000,
  };
  emit(incoming);
  emit(incoming);
  expect(show).toHaveBeenCalledExactlyOnceWith(
    'Bob',
    expect.objectContaining({
      body: 'Incoming call',
      silent: true,
      tag: '@me:example.org !room:example.org:$call',
    })
  );
  expect(mocks.sound).not.toHaveBeenCalled();
  emit({ type: 'incoming_call_ended', notification_event_id: '$call' });
  await Promise.resolve();
  expect(close).toHaveBeenCalledOnce();
  emit({ ...incoming, notification_event_id: '$next' });
  await vi.advanceTimersByTimeAsync(30000);
  expect(close).toHaveBeenCalledTimes(2);
  notifications.stop();
});

test('startup removes expired call banners left by background push', async () => {
  const expired = { data: { call: true, callExpiresAtMs: Date.now() - 1 }, close: vi.fn() };
  const active = { data: { call: true, callExpiresAtMs: Date.now() + 90000 }, close: vi.fn() };
  vi.stubGlobal('navigator', {
    serviceWorker: {
      getRegistration: () =>
        Promise.resolve({ getNotifications: () => Promise.resolve([expired, active]) }),
    },
  });
  const notifications = center();
  await vi.waitFor(() => {
    expect(expired.close).toHaveBeenCalledOnce();
  });
  expect(active.close).not.toHaveBeenCalled();
  notifications.stop();
});

test('a room read after it was unread retires its alerts', () => {
  const notifications = center();

  notifications.retireRead([room(2)]);
  expect(mocks.retire).not.toHaveBeenCalled();

  notifications.retireRead([room(0)]);
  expect(mocks.retire).toHaveBeenCalledWith('@me:example.org', ['!room:example.org']);
});

test('a room already read on another device retires a cold notification', () => {
  const notifications = center();

  notifications.retireRead([room(0)]);
  notifications.retireRead([room(0)]);

  expect(mocks.retire).toHaveBeenCalledExactlyOnceWith('@me:example.org', ['!room:example.org']);
});

test('batched posted alerts retain rooms read before the timer fires', () => {
  vi.useFakeTimers();
  const notifications = center();

  notifications.retireRead([room(0, '!one:example.org')]);
  notifications.retireRead([room(0, '!two:example.org')]);
  mocks.retireRead.mockClear();

  vi.advanceTimersByTime(1000);

  expect(mocks.retireRead).toHaveBeenCalledExactlyOnceWith(
    '@me:example.org',
    new Map([
      ['!one:example.org', null],
      ['!two:example.org', null],
    ])
  );
});

test('opening a room retires its alerts and tells the core to skip it', () => {
  const notifications = center();

  notifications.readRoom('!room:example.org');

  expect(mocks.setReadRoom).toHaveBeenCalledWith({ room_id: '!room:example.org' });
  expect(mocks.retire).toHaveBeenCalledWith('@me:example.org', ['!room:example.org']);
});

test('leaving a room clears the core-side gate', () => {
  const notifications = center();

  notifications.readRoom('!room:example.org');
  notifications.readRoom(null);

  expect(mocks.setReadRoom).toHaveBeenLastCalledWith({ room_id: null });
});

test('an Android push for the room being read is immediately retired', () => {
  const notifications = center();
  notifications.readRoom('!room:example.org');
  mocks.retire.mockClear();

  const handler = mocks.watchNativePushMessages.mock.calls[0]?.[0] as
    | ((message: { message: string }) => void)
    | undefined;
  handler?.({ message: JSON.stringify({ notification: { room_id: '!room:example.org' } }) });

  expect(mocks.retire).toHaveBeenCalledExactlyOnceWith('@me:example.org', ['!room:example.org']);
});

test("a read push for another account retires that account's alert and not the reader's", () => {
  const notifications = center();
  notifications.readRoom('!room:example.org');
  mocks.retire.mockClear();

  const handler = mocks.watchNativePushMessages.mock.calls[0]?.[0] as
    | ((message: { message: string }) => void)
    | undefined;
  handler?.({
    message: JSON.stringify({
      notification: {
        room_id: '!room:example.org',
        user_id: '@other:example.org',
        counts: { unread: 0 },
      },
    }),
  });

  expect(mocks.retire).toHaveBeenCalledExactlyOnceWith('@other:example.org', ['!room:example.org']);
});

function readThrough(eventId: string): RoomListItemView {
  return { ...room(0), latest_event: { event_id: eventId } } as RoomListItemView;
}

function push(eventId: string): void {
  const handler = mocks.watchNativePushMessages.mock.calls[0]?.[0] as
    | ((message: { message: string }) => void)
    | undefined;
  handler?.({
    message: JSON.stringify({
      notification: { room_id: '!room:example.org', event_id: eventId, counts: { unread: 1 } },
    }),
  });
}

test('an Android push for a message already read on another device is retired', () => {
  const notifications = center();
  notifications.retireRead([readThrough('$new')]);
  mocks.retire.mockClear();

  push('$new');

  expect(mocks.retire).toHaveBeenCalledExactlyOnceWith('@me:example.org', ['!room:example.org']);
});

test('an Android push that outruns its read message is retired once the message syncs', () => {
  const notifications = center();
  notifications.retireRead([readThrough('$old')]);
  mocks.retire.mockClear();

  push('$new');
  notifications.retireRead([readThrough('$old')]);
  expect(mocks.retire).not.toHaveBeenCalled();

  notifications.retireRead([readThrough('$new')]);
  expect(mocks.retire).toHaveBeenCalledExactlyOnceWith('@me:example.org', ['!room:example.org']);
});

test('an Android push for an unread message stands until the room is read', () => {
  const notifications = center();
  notifications.retireRead([readThrough('$old')]);
  mocks.retire.mockClear();

  push('$new');
  notifications.retireRead([withCounts({ ...readThrough('$new'), unread: 1, notifying: 1 })]);
  expect(mocks.retire).not.toHaveBeenCalled();

  notifications.retireRead([readThrough('$new')]);
  expect(mocks.retire).toHaveBeenCalledExactlyOnceWith('@me:example.org', ['!room:example.org']);
});

test('a native MSC4174 validation push without native handling is acknowledged without an alert', async () => {
  center();
  const handler = mocks.watchNativePushMessages.mock.calls[0]?.[0] as
    | ((message: { message: string }) => void)
    | undefined;

  handler?.({ message: JSON.stringify({ app_id: 'moe.sable.webpush', ack_token: 'token' }) });

  await vi.waitFor(() => {
    expect(mocks.ackWebPusher).toHaveBeenCalledWith({
      app_id: 'moe.sable.webpush',
      ack_token: 'token',
    });
  });
  expect(mocks.retire).not.toHaveBeenCalled();
});

test('native activation work is not acknowledged a second time by JavaScript', () => {
  center();
  const handler = mocks.watchNativePushMessages.mock.calls[0]?.[0] as
    | ((message: { message: string; nativeActivation: boolean }) => void)
    | undefined;
  handler?.({
    message: JSON.stringify({ app_id: 'moe.sable.webpush', ack_token: 'token' }),
    nativeActivation: true,
  });
  expect(mocks.ackWebPusher).not.toHaveBeenCalled();
  expect(mocks.retire).not.toHaveBeenCalled();
});

function invite(): NotificationView {
  return {
    user_id: '@me:example.org',
    room_id: '!room:example.org',
    event_id: null,
    room_name: 'Alice',
    room_avatar_url: null,
    is_direct: true,
    encrypted: false,
    sender: '@alice:example.org',
    sender_name: 'Alice',
    sender_avatar_url: null,
    body: 'invited you',
    emotes: [],
    mention: false,
    noisy: false,
  };
}

test('shows ordinary channel messages when browser notifications are enabled', async () => {
  const show = vi.fn();
  class BrowserNotification {
    static permission = 'granted';
    constructor(title: string, options: NotificationOptions) {
      show(title, options);
    }
    addEventListener() {}
    close() {}
  }
  vi.stubGlobal('Notification', BrowserNotification);
  preferences.systemNotifications = true;
  preferences.notificationContent = true;
  const notifications = center();
  notifications.present({
    ...invite(),
    event_id: '$message',
    is_direct: false,
    room_name: 'General',
    body: 'Hello everyone',
  });
  await vi.waitFor(() => {
    expect(show).toHaveBeenCalledWith(
      'General',
      expect.objectContaining({ body: 'Alice: Hello everyone' })
    );
  });
  expect(show.mock.calls[0]?.[1]).toHaveProperty(
    'tag',
    '@me:example.org !room:example.org:$message'
  );
  notifications.stop();
});

test('each message posts its own banner instead of replacing a room alert', async () => {
  const show = vi.fn();
  class BrowserNotification {
    static permission = 'granted';
    constructor(title: string, options: NotificationOptions) {
      show(title, options);
    }
    addEventListener() {}
    close() {}
  }
  vi.stubGlobal('Notification', BrowserNotification);
  preferences.systemNotifications = true;
  preferences.notificationContent = true;
  const notifications = center();

  for (const body of ['first', 'second']) {
    notifications.present({
      ...invite(),
      event_id: `$${body}`,
      is_direct: false,
      room_name: 'General',
      body,
    });
  }

  await vi.waitFor(() => {
    expect(show).toHaveBeenCalledTimes(2);
  });
  expect(show.mock.calls.map((call) => (call[1] as NotificationOptions).body)).toEqual([
    'Alice: first',
    'Alice: second',
  ]);
  expect(show.mock.calls.map((call) => (call[1] as NotificationOptions).tag)).toEqual([
    '@me:example.org !room:example.org:$first',
    '@me:example.org !room:example.org:$second',
  ]);
  notifications.stop();
});

test('reading a room closes every banner it posted', async () => {
  const show = vi.fn();
  const close = vi.fn();
  class BrowserNotification {
    static permission = 'granted';
    constructor(title: string, options: NotificationOptions) {
      show(title, options);
    }
    addEventListener() {}
    close = close;
  }
  vi.stubGlobal('Notification', BrowserNotification);
  preferences.systemNotifications = true;
  preferences.notificationContent = true;
  const notifications = center();

  notifications.present(message('$one'));
  notifications.present(message('$two'));
  await vi.waitFor(() => {
    expect(show).toHaveBeenCalledTimes(2);
  });

  notifications.retireRead([readThrough('$two')]);
  expect(close).toHaveBeenCalledTimes(2);
  notifications.stop();
});

test('a browser without the Notification constructor shows through the service worker', async () => {
  const showNotification = vi.fn().mockResolvedValue(undefined);
  const AndroidNotification = Object.assign(
    function () {
      throw new TypeError("Failed to construct 'Notification': Illegal constructor.");
    },
    { permission: 'granted' }
  );
  vi.stubGlobal('Notification', AndroidNotification);
  vi.stubGlobal('navigator', {
    serviceWorker: { getRegistration: () => Promise.resolve({ showNotification }) },
  });
  preferences.systemNotifications = true;
  preferences.notificationContent = true;
  const notifications = center();

  notifications.present({ ...invite(), event_id: '$message', room_name: 'General' });

  await vi.waitFor(() => {
    expect(showNotification).toHaveBeenCalledWith(
      'General',
      expect.objectContaining({
        data: {
          roomId: '!room:example.org',
          userId: '@me:example.org',
          eventId: '$message',
          postedAt: expect.any(Number) as number,
        },
      })
    );
  });
  expect(showNotification.mock.calls[0]?.[1]).toHaveProperty(
    'tag',
    '@me:example.org !room:example.org:$message'
  );
  notifications.stop();
});

test('web push browsers show through the service worker', async () => {
  const showNotification = vi.fn().mockResolvedValue(undefined);
  const construct = vi.fn();
  vi.stubGlobal(
    'Notification',
    Object.assign(
      function () {
        construct();
      },
      { permission: 'granted' }
    )
  );
  vi.stubGlobal('PushManager', function () {});
  vi.stubGlobal('navigator', {
    serviceWorker: { getRegistration: () => Promise.resolve({ showNotification }) },
  });
  preferences.systemNotifications = true;
  preferences.notificationContent = true;
  const notifications = center();

  notifications.present({ ...invite(), event_id: '$message', room_name: 'General' });

  await vi.waitFor(() => {
    expect(showNotification).toHaveBeenCalledWith(
      'General',
      expect.objectContaining({ tag: '@me:example.org !room:example.org:$message' })
    );
  });
  expect(construct).not.toHaveBeenCalled();
  notifications.stop();
});

test.each(['joined', 'left', 'banned'] as const)(
  'an invite survives unrelated updates until its membership becomes %s',
  (state) => {
    const notifications = center();
    notifications.present(invite());
    notifications.retireRead([]);
    notifications.retireRead([{ ...room(0), state: 'invited' }]);
    notifications.retireRead([
      { ...room(0), state: 'invited' },
      { ...room(2), room_id: '!other:example.org', state: 'joined' },
    ]);
    expect(mocks.retire).not.toHaveBeenCalled();

    notifications.retireRead([{ ...room(0), state }]);
    expect(mocks.retire).toHaveBeenCalledExactlyOnceWith('@me:example.org', ['!room:example.org']);
  }
);

test('rejecting an invite removes its entry from the SDK non-left room list', () => {
  const notifications = center();
  notifications.present(invite());
  notifications.retireRead([{ ...room(0), state: 'invited' }]);
  notifications.retireRead([]);
  expect(mocks.retire).toHaveBeenCalledExactlyOnceWith('@me:example.org', ['!room:example.org']);
});

function message(eventId: string): NotificationView {
  return { ...invite(), event_id: eventId, body: 'Hello', noisy: true };
}

test.each([
  ['darwin', 0],
  ['win32', 1],
])('message notifications on %s request attention %i times', async (platform, calls) => {
  const show = vi.fn();
  class BrowserNotification extends EventTarget {
    static permission = 'granted';
    constructor() {
      super();
      show();
    }
  }
  const requestAttention = vi.fn();
  vi.stubGlobal('Notification', BrowserNotification);
  vi.stubGlobal('sableElectron', { platform, requestAttention });
  preferences.systemNotifications = true;
  const notifications = center();

  notifications.present(message('$one'));
  await vi.waitFor(() => {
    expect(show).toHaveBeenCalledOnce();
  });

  expect(requestAttention).toHaveBeenCalledTimes(calls);
  notifications.stop();
});

test.each(['browser', 'electron'])(
  'clicking a %s notification opens its room and message',
  async (platform) => {
    const shown: BrowserNotification[] = [];
    class BrowserNotification extends EventTarget {
      static permission = 'granted';
      close = vi.fn();
      constructor() {
        super();
        shown.push(this);
      }
    }
    vi.stubGlobal('Notification', BrowserNotification);
    const focus = vi.fn();
    const showWindow = vi.fn();
    vi.stubGlobal('focus', focus);
    if (platform === 'electron')
      vi.stubGlobal('sableElectron', { showWindow, requestAttention: vi.fn() });
    preferences.systemNotifications = true;
    const open = vi.fn();
    const notifications = center(open);

    notifications.present(message('$one'));
    notifications.present({ ...message('$two'), room_id: '!other:example.org' });
    await vi.waitFor(() => {
      expect(shown).toHaveLength(2);
    });

    shown[1].dispatchEvent(new Event('click'));

    expect(showWindow).toHaveBeenCalledTimes(platform === 'electron' ? 1 : 0);
    expect(focus).toHaveBeenCalledTimes(platform === 'browser' ? 1 : 0);
    expect(shown[1].close).toHaveBeenCalledOnce();
    expect(shown[0].close).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledExactlyOnceWith('!other:example.org', '$two');
    notifications.stop();
  }
);

test('a message whose rule rings sounds every time, alert standing or not', () => {
  const notifications = center();

  notifications.present(message('$one'));
  notifications.present(message('$two'));
  notifications.present({ ...message('$three'), noisy: false });

  expect(mocks.sound).toHaveBeenCalledTimes(2);
});

test.each([
  ['the chime is set to none', () => (preferences.notificationChime = 'none')],
  ['the volume is zero', () => (preferences.soundsNotificationVolume = 0)],
])('a system alert makes no sound when %s', async (_name, mute) => {
  const show = vi.fn();
  class BrowserNotification extends EventTarget {
    static permission = 'granted';
    constructor(_title: string, options: NotificationOptions) {
      super();
      show(options.silent);
    }
  }
  vi.stubGlobal('Notification', BrowserNotification);
  vi.stubGlobal('sableElectron', { platform: 'darwin', requestAttention: vi.fn() });
  preferences.systemNotifications = true;
  mute();
  const notifications = center();

  notifications.present(message('$one'));
  await vi.waitFor(() => {
    expect(show).toHaveBeenCalledOnce();
  });

  expect(show).toHaveBeenCalledWith(true);
  notifications.stop();
});

test.each([
  ['darwin', [[false], [true]], 0],
  ['win32', [[false], [true]], 0],
  [null, [[true], [true]], 1],
])(
  'on %s a system alert plays the chime itself only where the OS has no sound of its own',
  async (platform, silent, chimes) => {
    const show = vi.fn();
    class BrowserNotification extends EventTarget {
      static permission = 'granted';
      constructor(_title: string, options: NotificationOptions) {
        super();
        show(options.silent);
      }
    }
    vi.stubGlobal('Notification', BrowserNotification);
    if (platform !== null) vi.stubGlobal('sableElectron', { platform, requestAttention: vi.fn() });
    preferences.systemNotifications = true;
    const notifications = center();

    notifications.present(message('$one'));
    notifications.present({ ...message('$two'), noisy: false });
    await vi.waitFor(() => {
      expect(show).toHaveBeenCalledTimes(2);
    });

    expect(show.mock.calls).toEqual(silent);
    expect(mocks.sound).toHaveBeenCalledTimes(chimes);
    notifications.stop();
  }
);

test.each([
  ['the server plays it', { playsSound: true, inhibited: false }, 0],
  ['the server has no sound capability', { playsSound: false, inhibited: false }, 1],
  ['the desktop is inhibited', { playsSound: false, inhibited: true }, 0],
])('on linux the chime is skipped when %s', async (_name, { playsSound, inhibited }, chimes) => {
  const bridge = {
    platform: 'linux',
    requestAttention: vi.fn(),
    showNotification: vi.fn().mockResolvedValue({ id: 7, playsSound }),
    notificationsInhibited: vi.fn().mockResolvedValue(inhibited),
    closeNotification: vi.fn(),
    onNotificationEvent: vi.fn(),
  };
  vi.stubGlobal('sableElectron', bridge);
  vi.stubGlobal(
    'Notification',
    class extends EventTarget {
      static permission = 'granted';
    }
  );
  preferences.systemNotifications = true;
  const notifications = center();

  notifications.present(message('$one'));
  await vi.waitFor(() => {
    expect(bridge.requestAttention).toHaveBeenCalled();
  });

  expect(bridge.showNotification).toHaveBeenCalledWith(expect.objectContaining({ sound: true }));
  expect(mocks.sound).toHaveBeenCalledTimes(chimes);
  notifications.stop();
});

test('on linux a click on the alert shows the window and opens the room', async () => {
  let deliver: (event: { id: number; event: 'clicked' | 'closed' }) => void = () => {};
  const bridge = {
    platform: 'linux',
    requestAttention: vi.fn(),
    showWindow: vi.fn(),
    showNotification: vi.fn().mockResolvedValue({ id: 7, playsSound: true }),
    notificationsInhibited: vi.fn().mockResolvedValue(false),
    closeNotification: vi.fn(),
    onNotificationEvent: vi.fn((callback: typeof deliver) => {
      deliver = callback;
      return () => {};
    }),
  };
  vi.stubGlobal('sableElectron', bridge);
  vi.stubGlobal(
    'Notification',
    class extends EventTarget {
      static permission = 'granted';
    }
  );
  preferences.systemNotifications = true;
  const open = vi.fn();
  const notifications = center(open);

  notifications.present(message('$one'));
  await vi.waitFor(() => {
    expect(bridge.requestAttention).toHaveBeenCalled();
  });
  deliver({ id: 7, event: 'clicked' });

  expect(bridge.showWindow).toHaveBeenCalled();
  expect(bridge.closeNotification).toHaveBeenCalledWith(7);
  expect(open).toHaveBeenCalledWith('!room:example.org', '$one');
  notifications.stop();
});

test('alerts posted while the app was away are retired once their room reads as read', () => {
  vi.useFakeTimers();
  const notifications = center();

  notifications.retireRead([room(0)]);
  notifications.retireRead([room(0), { ...room(3), room_id: '!busy:example.org' }]);
  expect(mocks.retireRead).not.toHaveBeenCalled();

  vi.advanceTimersByTime(1000);
  expect(mocks.retireRead).toHaveBeenCalledExactlyOnceWith(
    '@me:example.org',
    new Map([['!room:example.org', null]])
  );
});

test('posted alerts are left alone while read alerts stay standing', () => {
  vi.useFakeTimers();
  preferences.clearNotificationsOnRead = false;
  const notifications = center();

  notifications.retireRead([room(0)]);
  vi.advanceTimersByTime(1000);

  expect(mocks.retireRead).not.toHaveBeenCalled();
});

test('a first sweep retires every read room in one call', () => {
  const notifications = center();
  const rooms = Array.from({ length: 500 }, (_unused, index) => ({
    ...room(0),
    room_id: `!read${index}:example.org`,
  }));

  notifications.retireRead(rooms);

  expect(mocks.retire).toHaveBeenCalledExactlyOnceWith(
    '@me:example.org',
    rooms.map((read) => read.room_id)
  );
});

test.each([
  [null, '/favicon.png'],
  ['https://cdn.example/icon.png', 'https://cdn.example/icon.png'],
])('a message without an avatar shows the %s favicon as its icon', async (configured, icon) => {
  const show = vi.fn();
  class BrowserNotification {
    static permission = 'granted';
    constructor(title: string, options: NotificationOptions) {
      show(title, options);
    }
    addEventListener() {}
    close() {}
  }
  vi.stubGlobal('Notification', BrowserNotification);
  mocks.faviconUrl.mockReturnValue(configured);
  preferences.systemNotifications = true;
  preferences.notificationContent = true;
  const notifications = center();
  notifications.present({ ...invite(), event_id: '$message' });
  await vi.waitFor(() => {
    expect(show).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ icon }));
  });
  mocks.faviconUrl.mockReturnValue(null);
  notifications.stop();
});

test('a notification for a room the list still shows as read is not retired by the sweep', () => {
  class BrowserNotification extends EventTarget {
    static permission = 'granted';
    close = vi.fn();
  }
  vi.stubGlobal('Notification', BrowserNotification);
  preferences.systemNotifications = true;
  const notifications = center();
  notifications.retireRead([room(0)]);
  mocks.retire.mockClear();

  notifications.present(message('$new'));
  notifications.retireRead([room(0)]);
  expect(mocks.retire).not.toHaveBeenCalled();

  notifications.retireRead([withCounts({ ...readThrough('$new'), unread: 1, notifying: 1 })]);
  notifications.retireRead([readThrough('$new')]);
  expect(mocks.retire).toHaveBeenCalledExactlyOnceWith('@me:example.org', ['!room:example.org']);
});

test('only the opened room is retired when another room has a pending alert', () => {
  const notifications = center();
  notifications.present(message('$dm'));
  mocks.retire.mockClear();

  notifications.readRoom('!other:example.org');

  expect(mocks.retire).toHaveBeenCalledExactlyOnceWith('@me:example.org', ['!other:example.org']);
});

test('a pending alert is released once the room list moves past its event', () => {
  const notifications = center();
  notifications.retireRead([room(0)]);
  notifications.present(message('$new'));
  mocks.retire.mockClear();

  notifications.retireRead([
    { ...room(0), latest_event: { event_id: '$newer', timestamp: Date.now() } } as RoomListItemView,
  ]);

  expect(mocks.retire).toHaveBeenCalledExactlyOnceWith('@me:example.org', ['!room:example.org']);
});

function bannerMessage(overrides: Partial<NotificationView> = {}): NotificationView {
  return {
    user_id: '@me:example.org',
    room_id: '!room:example.org',
    event_id: '$one',
    room_name: 'Room',
    room_avatar_url: null,
    is_direct: false,
    encrypted: false,
    sender: '@bob:example.org',
    sender_name: 'Bob',
    sender_avatar_url: null,
    body: 'hello',
    emotes: [],
    mention: false,
    noisy: true,
    ...overrides,
  };
}

function stubSystemAlerts(): ReturnType<typeof vi.fn> {
  const show = vi.fn();
  class BrowserNotification extends EventTarget {
    static permission = 'granted';
    constructor(title: string, options: NotificationOptions) {
      super();
      show(title, options);
    }
    close = vi.fn();
  }
  vi.stubGlobal('Notification', BrowserNotification);
  preferences.systemNotifications = true;
  preferences.notificationContent = true;
  return show;
}

test('mentions and direct messages become one in-app banner per room instead of a system alert', async () => {
  const show = stubSystemAlerts();
  preferences.inAppBanners = true;
  const notifications = center();

  notifications.present(bannerMessage({ mention: true }));
  notifications.present(bannerMessage({ mention: true, event_id: '$two', body: 'again' }));
  notifications.present(
    bannerMessage({ room_id: '!dm:example.org', is_direct: true, event_id: '$dm' })
  );

  expect(notifications.banners.items.map((banner) => [banner.roomId, banner.count])).toEqual([
    ['!room:example.org', 2],
    ['!dm:example.org', 1],
  ]);
  expect(notifications.banners.items[0]).toMatchObject({ eventId: '$two', body: 'Bob: again' });

  notifications.present(bannerMessage({ room_id: '!quiet:example.org', event_id: '$plain' }));
  await vi.waitFor(() => {
    expect(show).toHaveBeenCalledOnce();
  });
  expect(notifications.banners.items).toHaveLength(2);
  notifications.stop();
  expect(notifications.banners.items).toEqual([]);
});

test('reading a room removes its banner', () => {
  preferences.inAppBanners = true;
  const notifications = center();

  notifications.present(bannerMessage({ mention: true }));
  notifications.readRoom('!room:example.org');

  expect(notifications.banners.items).toEqual([]);
});

test('without in-app banners a mention still raises a system alert', async () => {
  const show = stubSystemAlerts();
  const notifications = center();

  notifications.present(bannerMessage({ mention: true }));

  await vi.waitFor(() => {
    expect(show).toHaveBeenCalledOnce();
  });
  expect(notifications.banners.items).toEqual([]);
  notifications.stop();
});

test('an unfocused window and an invite keep the system alert', async () => {
  const show = stubSystemAlerts();
  preferences.inAppBanners = true;
  const notifications = center();

  notifications.present(
    bannerMessage({ event_id: null, mention: true, room_id: '!invite:example.org' })
  );
  const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
  notifications.present(bannerMessage({ mention: true }));
  focus.mockRestore();

  await vi.waitFor(() => {
    expect(show).toHaveBeenCalledTimes(2);
  });
  expect(notifications.banners.items).toEqual([]);
  notifications.stop();
});

test('a held banner keeps its place and nothing is dropped', () => {
  preferences.inAppBanners = true;
  const notifications = center();
  const rooms = ['!a:example.org', '!b:example.org', '!c:example.org', '!d:example.org'];

  notifications.present(bannerMessage({ room_id: rooms[0], event_id: '$a', mention: true }));
  notifications.banners.hold(rooms[0]);
  for (const room_id of rooms.slice(1)) {
    notifications.present(bannerMessage({ room_id, event_id: `$${room_id}`, mention: true }));
  }
  notifications.present(bannerMessage({ room_id: rooms[0], event_id: '$a2', mention: true }));

  expect(notifications.banners.items.map((banner) => [banner.roomId, banner.count])).toEqual([
    [rooms[0], 2],
    [rooms[1], 1],
    [rooms[2], 1],
    [rooms[3], 1],
  ]);

  notifications.banners.release(rooms[0]);
  notifications.present(bannerMessage({ room_id: rooms[2], event_id: '$c2', mention: true }));
  expect(notifications.banners.items[0]?.roomId).toBe(rooms[2]);
  notifications.stop();
});

test('the screen reader hears each banner once, not the ones left behind', () => {
  preferences.inAppBanners = true;
  const notifications = center();

  notifications.present(
    bannerMessage({ room_id: '!a:example.org', event_id: '$a', mention: true })
  );
  notifications.present(
    bannerMessage({ room_id: '!b:example.org', event_id: '$b', is_direct: true })
  );
  const announced = notifications.banners.announced;
  notifications.banners.dismiss('!b:example.org');

  expect(announced?.roomId).toBe('!b:example.org');
  expect(notifications.banners.announced).toBe(announced);
  notifications.banners.dismissAll();
  expect(notifications.banners.items).toEqual([]);
  notifications.stop();
});

test('a banner reply for an account that is not signed in fails instead of vanishing', async () => {
  preferences.inAppBanners = true;
  const notifications = center();
  notifications.present(bannerMessage({ mention: true, user_id: '@other:example.org' }));
  const [banner] = notifications.banners.items;

  await expect(notifications.replyToBanner(banner, 'hi')).rejects.toThrow();
  expect(notifications.banners.items).toHaveLength(1);
  notifications.stop();
});
