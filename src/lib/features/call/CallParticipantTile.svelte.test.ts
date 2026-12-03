// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { flushSync } from 'svelte';
import type { Room } from 'livekit-client';

vi.mock('#lib/platform/overlay-back.svelte.js', () => ({ holdOverlayBack: vi.fn() }));

import CallParticipantTile from './CallParticipantTile.svelte';

function mountTile() {
  render(CallParticipantTile, {
    participant: { identity: '@bob:example.org:DEVICE', microphone: undefined },
    source: 'camera',
    room: undefined,
    name: 'Bob',
    userId: '@bob:example.org',
    avatar: null,
  });
  return userEvent.setup();
}

async function openFromContextMenu(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.pointer({ keys: '[MouseRight]', target: screen.getByRole('listitem') });
}

const panel = () => screen.queryByRole('slider', { name: 'Volume for Bob' });

test('closes the volume panel on a pointer down outside it', async () => {
  const user = mountTile();
  await openFromContextMenu(user);
  expect(panel()).toBeInTheDocument();

  await user.pointer({ keys: '[MouseLeft]', target: screen.getByText('100%') });
  expect(panel()).toBeInTheDocument();

  await user.pointer({ keys: '[MouseLeft]', target: document.body });
  expect(panel()).not.toBeInTheDocument();
});

test('closes the volume panel on Escape', async () => {
  const user = mountTile();
  await openFromContextMenu(user);

  await user.keyboard('{Escape}');
  expect(panel()).not.toBeInTheDocument();
});

test('our own camera on a native call is a slot for the native view', () => {
  const localVideo = {
    place: vi.fn(() => Promise.resolve()),
    clear: vi.fn(() => Promise.resolve()),
  };
  const { container, unmount } = render(CallParticipantTile, {
    participant: {
      identity: '@kris:example.org:PHONE',
      local: true,
      camera: { id: 'camera', muted: false, subscribed: true },
    },
    source: 'camera',
    room: undefined,
    localVideo,
    name: 'Kris',
    userId: '@kris:example.org',
    avatar: null,
  });

  expect(container.querySelector('video')).not.toBeInTheDocument();
  expect(container.querySelector('div.video')).toBeInTheDocument();
  expect(screen.getByText('Kris')).toBeInTheDocument();

  unmount();
  expect(localVideo.clear).toHaveBeenCalled();
});

test('a watched remote screen on a native call is a slot for the native view', () => {
  const remoteVideo = {
    place: vi.fn(() => Promise.resolve()),
    clear: vi.fn(() => Promise.resolve()),
  };
  const { container, unmount } = render(CallParticipantTile, {
    participant: {
      identity: 'bob',
      screenShare: { id: 'TR_1', muted: false, subscribed: true },
    },
    source: 'screen',
    room: undefined,
    remoteVideo,
    watchingScreen: true,
    onWatchScreen: vi.fn(),
    name: 'Bob',
    userId: '@bob:example.org',
    avatar: null,
  });

  expect(container.querySelector('video')).not.toBeInTheDocument();
  expect(container.querySelector('div.video')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Stop watching Bob’s screen' })).toBeInTheDocument();

  unmount();
  expect(remoteVideo.clear).toHaveBeenCalledWith('TR_1');
});

test('a remote camera on a native call is a slot for its own native view', () => {
  const remoteVideo = {
    place: vi.fn(() => Promise.resolve()),
    clear: vi.fn(() => Promise.resolve()),
  };
  const { container, unmount } = render(CallParticipantTile, {
    participant: {
      identity: 'bob',
      camera: { id: 'TR_2', muted: false, subscribed: true },
    },
    source: 'camera',
    room: undefined,
    remoteVideo,
    name: 'Bob',
    userId: '@bob:example.org',
    avatar: null,
  });

  expect(container.querySelector('video')).not.toBeInTheDocument();
  expect(container.querySelector('div.video')).toBeInTheDocument();

  unmount();
  expect(remoteVideo.clear).toHaveBeenCalledWith('TR_2');
});

test('expands native video without browser fullscreen support', async () => {
  const remoteVideo = {
    place: vi.fn(() => Promise.resolve()),
    clear: vi.fn(() => Promise.resolve()),
  };
  const { container, rerender, unmount } = render(CallParticipantTile, {
    participant: {
      identity: 'bob',
      screenShare: { id: 'TR_1', muted: false, subscribed: true },
    },
    source: 'screen',
    room: undefined,
    remoteVideo,
    watchingScreen: true,
    name: 'Bob',
    userId: '@bob:example.org',
    avatar: null,
  });
  const tile = screen.getByRole('listitem');
  const slot = tile.querySelector('.video');
  const user = userEvent.setup();

  await user.click(screen.getByRole('button', { name: 'Full screen' }));
  expect(tile.parentElement).toBe(document.body);
  expect(tile).toHaveClass('expanded');
  expect(tile.querySelector('.video')).toBe(slot);

  await user.click(screen.getByRole('button', { name: 'Exit full screen' }));
  expect(container).toContainElement(tile);
  expect(tile).not.toHaveClass('expanded');

  await user.click(screen.getByRole('button', { name: 'Full screen' }));
  await user.keyboard('{Escape}');
  expect(container).toContainElement(tile);

  await user.click(screen.getByRole('button', { name: 'Full screen' }));
  await rerender({ watchingScreen: false });
  expect(container).toContainElement(tile);
  expect(tile).not.toHaveClass('expanded');

  await rerender({ watchingScreen: true });
  await user.click(screen.getByRole('button', { name: 'Full screen' }));
  unmount();
  expect(tile).not.toBeInTheDocument();
});

test('the volume button still toggles the panel closed', async () => {
  const user = mountTile();
  await openFromContextMenu(user);

  await user.click(screen.getByRole('button', { name: 'Volume for Bob' }));
  expect(panel()).not.toBeInTheDocument();
});

function mountScreen(screenShareAudio: boolean, onVolumeChange = vi.fn()) {
  render(CallParticipantTile, {
    participant: {
      identity: '@bob:example.org:DEVICE',
      screenShare: { id: 'TR_video', muted: false, subscribed: true },
      screenShareAudio: screenShareAudio
        ? { id: 'TR_audio', muted: false, subscribed: true }
        : undefined,
    },
    source: 'screen',
    watchingScreen: true,
    room: undefined,
    name: 'Bob',
    userId: '@bob:example.org',
    avatar: null,
    onVolumeChange,
  });
  return userEvent.setup();
}

test('a shared screen with sound has its own volume, apart from the voice', async () => {
  const onVolumeChange = vi.fn();
  const user = mountScreen(true, onVolumeChange);

  await user.click(screen.getByRole('button', { name: 'Volume of Bob’s screen' }));
  const slider = screen.getByRole('slider', { name: 'Volume of Bob’s screen' });
  slider.focus();
  await user.keyboard('{ArrowLeft}');

  expect(screen.getByText('99%')).toBeInTheDocument();
  expect(onVolumeChange).not.toHaveBeenCalled();
  expect(JSON.parse(localStorage.getItem('sable-call-volumes') ?? '{}')).toMatchObject({
    'screen:@bob:example.org': 0.99,
  });
});

test('a shared screen without sound offers no volume', () => {
  mountScreen(false);

  expect(screen.queryByRole('button', { name: 'Volume of Bob’s screen' })).not.toBeInTheDocument();
});

test('attaches screen video only while watching and detaches it when stopped', async () => {
  const track = { attach: vi.fn(), detach: vi.fn() };
  const onWatchScreen = vi.fn();
  const room = {
    remoteParticipants: new Map([['bob', { getTrackPublication: () => ({ track }) }]]),
  } as unknown as Room;
  const { container, rerender } = render(CallParticipantTile, {
    participant: {
      identity: 'bob',
      screenShare: { id: 'video', muted: false, subscribed: true },
      screenShareAudio: { id: 'audio', muted: false, subscribed: true },
    },
    source: 'screen',
    room,
    name: 'Bob',
    userId: '@bob:example.org',
    avatar: null,
    watchingScreen: false,
    onWatchScreen,
  });
  expect(screen.getByText('Bob’s screen')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Watch Bob’s screen' })).toHaveTextContent('Watch');
  expect(track.attach).not.toHaveBeenCalled();
  expect(container.querySelector('video')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Volume of Bob’s screen' })).not.toBeInTheDocument();

  await rerender({ watchingScreen: true });
  const video = container.querySelector('video');
  expect(track.attach).toHaveBeenCalledWith(video);
  await userEvent.setup().click(screen.getByRole('button', { name: 'Stop watching Bob’s screen' }));
  expect(onWatchScreen).toHaveBeenCalledOnce();

  await rerender({ watchingScreen: false });
  expect(track.detach).toHaveBeenCalledWith(video);
  expect(container.querySelector('video')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Watch Bob’s screen' })).toBeInTheDocument();
});

test('a watched screen attaches the track that arrives after a resubscribe', () => {
  const first = { attach: vi.fn(), detach: vi.fn() };
  const second = { attach: vi.fn(), detach: vi.fn() };
  let track: typeof first | undefined = first;
  const room = {
    remoteParticipants: new Map([['bob', { getTrackPublication: () => ({ track }) }]]),
  } as unknown as Room;
  const participant = $state({
    identity: 'bob',
    screenShare: { id: 'video', muted: false, subscribed: true },
  });
  const { container } = render(CallParticipantTile, {
    participant,
    source: 'screen',
    room,
    name: 'Bob',
    userId: '@bob:example.org',
    avatar: null,
    watchingScreen: true,
  });
  const video = container.querySelector('video');
  expect(first.attach).toHaveBeenCalledWith(video);

  track = undefined;
  participant.screenShare.subscribed = false;
  flushSync();
  expect(first.detach).toHaveBeenCalledWith(video);

  track = second;
  participant.screenShare.subscribed = true;
  flushSync();
  expect(second.attach).toHaveBeenCalledWith(video);
});

test('says why a participant on an unverified device cannot be heard', () => {
  const props = {
    participant: { identity: '@bob:example.org:DEVICE', microphone: undefined },
    source: 'camera' as const,
    room: undefined,
    name: 'Bob',
    userId: '@bob:example.org',
    avatar: null,
  };
  const { unmount } = render(CallParticipantTile, props);
  expect(screen.queryByText(/isn't verified/)).not.toBeInTheDocument();
  unmount();

  render(CallParticipantTile, { ...props, unverified: true });
  expect(screen.getByText("Can't be heard: their device isn't verified")).toBeInTheDocument();
});

test('a deafened participant shows as deafened rather than muted', () => {
  const props = {
    participant: { identity: '@bob:example.org:DEVICE', microphone: undefined },
    source: 'camera' as const,
    room: undefined,
    name: 'Bob',
    userId: '@bob:example.org',
    avatar: null,
  };
  const { unmount } = render(CallParticipantTile, props);
  expect(screen.getByText('Muted')).toBeInTheDocument();
  expect(screen.queryByText('Deafened')).not.toBeInTheDocument();
  unmount();

  render(CallParticipantTile, { ...props, deafened: true });
  expect(screen.getByText('Deafened')).toBeInTheDocument();
  expect(screen.queryByText('Muted')).not.toBeInTheDocument();
});
