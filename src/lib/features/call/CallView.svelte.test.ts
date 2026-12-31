// @vitest-environment happy-dom

import { render, screen, within } from '@testing-library/svelte';
import { flushSync } from 'svelte';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, onTestFinished, test, vi } from 'vitest';

vi.mock('./call-telemetry', () => ({
  CallTelemetry: vi.fn(),
  safeCallCode: (code: string) => code,
}));
vi.mock('#lib/platform/overlay-back.svelte.js', () => ({ holdOverlayBack: vi.fn() }));
vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));

import type { CallMemberView } from '#src/generated/protocol';
import type { CoreClient } from '#lib/core/client.svelte.js';
import { goto } from '#lib/test-support/app-navigation.js';
import { CallSession } from './call-session.svelte.js';
import { pendingReport } from '#lib/features/feedback/report-problem.svelte.js';
import type { CallPin } from './call-layout';
import type { CallParticipant } from './call-transport';
import { idleTransportState } from './call-transport';
import CallViewHarness from './CallViewHarness.test.svelte';

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(HTMLElement.prototype, 'requestFullscreen');
  Reflect.deleteProperty(document, 'fullscreenEnabled');
});

function mockBrowserFullscreen() {
  const request = vi.fn(() => Promise.resolve());
  Object.defineProperty(HTMLElement.prototype, 'requestFullscreen', {
    configurable: true,
    value: request,
  });
  Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, value: true });
  return request;
}

const shared = { id: 's', muted: false, subscribed: true };

function mountBothSharing(
  self: CallParticipant = { identity: 'me:AAAA', local: true, screenShare: shared },
  others: CallParticipant[] = [{ identity: 'me:BBBB', screenShare: shared }],
  otherUserId = '@there:x',
  watchedScreenShareIds = [shared.id],
  native = false
) {
  const toggleWatchScreenShare = vi.fn();
  let layout = $state.raw<CallPin>({ pinned: null, gridForced: false });
  const session = {
    lifecycle: 'active',
    mediaReady: true,
    failure: null,
    deviceError: null,
    connectedAt: null,
    startedAt: null,
    get layout() {
      return layout;
    },
    set layout(next: CallPin) {
      layout = next;
    },
    watchedScreenShareIds,
    views: 0,
    deafened: false,
    encryptsMedia: false,
    canScreenShare: true,
    reactions: new Map(),
    customReactions: { list: [], load: async () => {} },
    ownReactionActive: false,
    canSwitchCamera: false,
    localVideo: undefined,
    remoteVideo: native
      ? { place: vi.fn(() => Promise.resolve()), clear: vi.fn(() => Promise.resolve()) }
      : undefined,
    rooms: [],
    members: [
      {
        user_id: '@here:x',
        device_id: 'AAAA',
        identity: 'me:AAAA',
        backend_id: null,
        joined_ts: 0,
        screen_sharing: false,
        deafened: false,
      },
      {
        user_id: otherUserId,
        device_id: 'BBBB',
        identity: 'me:BBBB',
        backend_id: null,
        joined_ts: 0,
        screen_sharing: false,
        deafened: false,
      },
    ],
    transport: {
      ...idleTransportState(),
      connection: 'connected',
      self,
      participants: others,
    },
    roomFor: () => undefined,
    toggleWatchScreenShare,
  } as unknown as CallSession;
  return { session, toggleWatchScreenShare, ...render(CallViewHarness, { session, members: [] }) };
}

const callMember = (user_id: string): CallMemberView => ({
  user_id,
  device_id: 'DEVICE',
  identity: user_id,
  alternate_identity: null,
  backend_id: null,
  joined_ts: 0,
  screen_sharing: false,
  deafened: false,
  unverified_device: false,
});

test('pins either screen of an account sharing from two devices, and unpins to the grid', async () => {
  const user = userEvent.setup();
  const { container } = mountBothSharing();
  const spotlight = () => {
    const featured = container.querySelector<HTMLElement>('.featured');
    if (!featured) throw new Error('no featured tile');
    return within(featured);
  };
  const strip = () => within(screen.getByRole('list', { name: /participants?$/ }));

  expect(
    spotlight().getByRole('button', { name: 'Unpin @there:x’s screen', pressed: true })
  ).toBeInTheDocument();

  await user.click(strip().getByRole('button', { name: 'Pin @here:x’s screen' }));
  expect(spotlight().getByRole('button', { name: 'Unpin @here:x’s screen' })).toBeInTheDocument();
  expect(strip().getAllByRole('button', { name: /^Pin .*’s screen$/ })).toHaveLength(1);

  await user.click(spotlight().getByRole('button', { name: 'Unpin @here:x’s screen' }));
  expect(spotlight().getByRole('button', { name: 'Unpin @there:x’s screen' })).toBeInTheDocument();

  await user.click(spotlight().getByRole('button', { name: 'Unpin @there:x’s screen' }));
  expect(container.querySelector('.featured')).not.toBeInTheDocument();
  expect(container.querySelector('.grid')).toBeInTheDocument();
});

test('offers a separate tile for an available remote screen', async () => {
  const user = userEvent.setup();
  const { container, toggleWatchScreenShare } = mountBothSharing(
    { identity: 'me:AAAA', local: true },
    [{ identity: 'me:BBBB', screenShare: shared }],
    '@there:x',
    []
  );
  expect(container.querySelector('.featured')).not.toBeInTheDocument();
  expect(screen.getByText('@there:x’s screen')).toBeInTheDocument();
  expect(container.querySelector('video')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Watch @there:x’s screen' }));
  expect(toggleWatchScreenShare).toHaveBeenCalledWith('s');
});

test('stopping a pinned screen keeps other screens playing', async () => {
  const user = userEvent.setup();
  const session = new CallSession({} as CoreClient);
  session.lifecycle = 'active';
  session.mediaReady = true;
  session.members = ['@there:x', '@another:x'].map(callMember);
  session.transport = {
    ...idleTransportState(),
    connection: 'connected',
    self: { identity: '@here:x', local: true },
    participants: [
      { identity: '@there:x', screenShare: shared },
      { identity: '@another:x', screenShare: { ...shared, id: 'other' } },
    ],
  };
  const { container } = render(CallViewHarness, { session, members: [] });

  expect(screen.getByText('@there:x’s screen')).toBeInTheDocument();
  expect(container.querySelector('video')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Watch @there:x’s screen' }));
  expect(container.querySelector('.featured video')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Watch @another:x’s screen' }));
  expect(container.querySelectorAll('.featured video')).toHaveLength(2);
  await user.click(screen.getByRole('button', { name: 'Pin @there:x’s screen' }));
  await user.click(screen.getByRole('button', { name: 'Stop watching @there:x’s screen' }));
  expect(screen.getByText('@there:x’s screen')).toBeInTheDocument();
  expect(container.querySelectorAll('video')).toHaveLength(1);
  expect(
    screen.getByRole('button', { name: 'Stop watching @another:x’s screen' })
  ).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Stop watching @another:x’s screen' }));
  expect(container.querySelector('video')).not.toBeInTheDocument();
  expect(container.querySelector('.featured')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Watch @there:x’s screen' }));
  expect(container.querySelector('.featured video')).toBeInTheDocument();

  session.transport = {
    ...session.transport,
    participants: [{ identity: '@another:x', screenShare: { ...shared, id: 'other' } }],
  };
  await vi.waitFor(() => {
    expect(screen.queryByText('@there:x’s screen')).not.toBeInTheDocument();
    expect(container.querySelector('video')).not.toBeInTheDocument();
  });
});

test('the call view counts itself as watching while it is on screen', () => {
  const { session, unmount } = mountBothSharing();
  expect(session.views).toBe(1);
  unmount();
  expect(session.views).toBe(0);
});

test('exits native fullscreen before opening call settings', async () => {
  const request = mockBrowserFullscreen();
  const { container, session, rerender, unmount } = mountBothSharing(
    undefined,
    undefined,
    undefined,
    undefined,
    true
  );
  const stage = screen.getByRole('region', { name: 'Call' });
  const user = userEvent.setup();
  await user.click(within(stage).getAllByRole('button', { name: 'Full screen' })[0]);
  expect(request).not.toHaveBeenCalled();
  expect(stage.parentElement).toBe(document.body);
  expect(stage).toHaveClass('expanded');

  const onOpenSettings = vi.fn();
  await rerender({ session, members: [], onOpenSettings });
  await user.click(screen.getByRole('button', { name: 'Call settings' }));
  expect(onOpenSettings).toHaveBeenCalledOnce();
  expect(container).toContainElement(stage);
  expect(stage).not.toHaveClass('expanded');

  await user.click(within(stage).getAllByRole('button', { name: 'Full screen' })[0]);
  unmount();
  expect(stage).not.toBeInTheDocument();
});

test('reporting a problem from a call opens the support room with a call snapshot', async () => {
  mountBothSharing();
  await userEvent.setup().click(screen.getByRole('button', { name: 'Report a problem' }));
  await vi.waitFor(() => {
    expect(goto).toHaveBeenCalledOnce();
  });
  expect(goto).toHaveBeenCalledWith(expect.stringContaining('/to/%23general%3Asable.moe'));
  expect(pendingReport.current?.room).toBe('#general:sable.moe');
  expect(pendingReport.current?.description).toContain('"lifecycle": "active"');
  expect(pendingReport.current?.description).toContain('"members": 2');
  pendingReport.current = null;
});

function watchingScreenWith(other: CallParticipant) {
  const session = new CallSession({} as CoreClient);
  session.lifecycle = 'active';
  session.mediaReady = true;
  session.watchedScreenShareIds = [shared.id];
  session.members = ['@there:x', other.identity].map(callMember);
  session.transport = {
    ...idleTransportState(),
    connection: 'connected',
    self: { identity: '@here:x', local: true },
    participants: [{ identity: '@there:x', screenShare: shared }, other],
  };
  return session;
}

function collapsedOnScreen() {
  const session = watchingScreenWith({
    identity: '@third:x',
    camera: { id: 'cam', muted: false, subscribed: true },
  });
  session.participantsCollapsed = true;
  return { session, ...render(CallViewHarness, { session, members: [] }) };
}

test('a screen shared while participants are collapsed can still be watched', async () => {
  const { session } = collapsedOnScreen();
  expect(screen.queryByRole('list', { name: /participants?$/ })).not.toBeInTheDocument();

  session.transport = {
    ...session.transport,
    participants: session.transport.participants.map((participant) =>
      participant.identity === '@third:x'
        ? { ...participant, screenShare: { ...shared, id: 'new' } }
        : participant
    ),
  };

  const strip = await screen.findByRole('list', { name: '1 participant' });
  expect(
    within(strip).getByRole('button', { name: 'Watch @third:x’s screen' })
  ).toBeInTheDocument();
  expect(within(strip).queryByText('@here:x')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Show participants' })).toBeInTheDocument();
});

test('the ticking call duration stays out of what screen readers announce', () => {
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  const session = new CallSession({} as CoreClient);
  session.lifecycle = 'active';
  session.mediaReady = true;
  session.connectedAt = Date.now();
  session.members = [{ ...callMember('@there:x'), identity: 'them:BBBB' }];
  session.transport = {
    ...idleTransportState(),
    connection: 'connected',
    self: { identity: '@here:x', local: true },
    participants: [{ identity: 'them:BBBB' }],
  };
  const { container } = render(CallViewHarness, { session, members: [] });
  const live = () =>
    [...container.querySelectorAll('[role="status"], [aria-live]')].map((node) => node.textContent);
  const before = live();
  expect(before).toEqual(['Connected', '1 other person in the call']);
  const timer = screen.getByRole('timer');
  expect(timer).toHaveTextContent('0:00');

  vi.advanceTimersByTime(3000);
  flushSync();

  expect(timer).toHaveTextContent('0:03');
  expect(live()).toEqual(before);
});

test('marks people the call cannot place or whose media it refuses', () => {
  const session = new CallSession({} as CoreClient);
  session.lifecycle = 'active';
  session.mediaReady = true;
  session.members = [{ ...callMember('@plain:x'), identity: 'plain' }];
  session.transport = {
    ...idleTransportState(),
    connection: 'connected',
    self: { identity: '@here:x', local: true },
    participants: [
      { identity: 'plain', unencrypted: true },
      { identity: 'stranger', microphone: { id: 'mic', muted: false, subscribed: true } },
    ],
  };

  render(CallViewHarness, { session, members: [] });

  expect(screen.getByText("Blocked: their audio and video aren't encrypted")).toBeInTheDocument();
  expect(screen.getByText('Unknown participant')).toBeInTheDocument();
  expect(
    screen.getAllByText('Connected to this call, but not listed in the room as taking part')
  ).toHaveLength(1);
});
