import { afterEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

vi.mock('./call-telemetry', () => ({ CallTelemetry: vi.fn() }));
vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));

import type { CallSession } from './call-session.svelte.js';
import { idleTransportState, type CallParticipant } from './call-transport';
import CallViewHarness from './CallViewHarness.test.svelte';

afterEach(() => vi.restoreAllMocks());

const track = { id: 'camera', muted: false, subscribed: true };
const share = { id: 'share', muted: false, subscribed: true };

function activeCall({
  nativeVideo = true,
  participants = [{ identity: 'bob', camera: track, microphone: track }],
  watchedScreenShareIds = [],
}: {
  nativeVideo?: boolean;
  participants?: CallParticipant[];
  watchedScreenShareIds?: string[];
} = {}): CallSession {
  const overlay = { place: vi.fn(() => Promise.resolve()), clear: vi.fn(() => Promise.resolve()) };
  return {
    lifecycle: 'active',
    mediaReady: true,
    failure: null,
    deviceError: null,
    startedAt: null,
    layout: { pinned: null, gridForced: false },
    watchedScreenShareIds,
    views: 0,
    deafened: false,
    microphoneEnabled: true,
    inputMode: 'voice-activity',
    encryptsMedia: false,
    canScreenShare: true,
    reactions: new Map(),
    customReactions: { list: [], load: async () => {} },
    ownReactionActive: false,
    canSwitchCamera: true,
    audioRoutes: { list: () => Promise.resolve([]), select: () => Promise.resolve() },
    localVideo: nativeVideo ? overlay : undefined,
    remoteVideo: nativeVideo ? overlay : undefined,
    rooms: [],
    members: [],
    transport: {
      ...idleTransportState(),
      connection: 'connected',
      microphoneEnabled: true,
      self: { identity: 'me', local: true },
      participants,
    },
    roomFor: () => undefined,
    toggleWatchScreenShare: vi.fn(),
  } as unknown as CallSession;
}

async function renderCall(session = activeCall()) {
  const { container } = await render(CallViewHarness, {
    session,
    members: [],
    onOpenSettings: vi.fn(),
  });
  container.style.cssText = 'display:flex;width:402px;height:700px';
  return container;
}

async function renderWatchedScreen(width = 1200, height = 800) {
  await page.viewport(width, height);
  const container = await renderCall(
    activeCall({
      nativeVideo: false,
      participants: [{ identity: 'bob', camera: track, microphone: track, screenShare: share }],
      watchedScreenShareIds: [share.id],
    })
  );
  container.style.cssText = `display:flex;width:${String(width)}px;height:${String(height)}px`;
  const frame = container.querySelector<HTMLElement>('.featured .zoom-frame');
  const video = frame?.querySelector<HTMLVideoElement>('video');
  const tile = frame?.closest<HTMLElement>('.tile');
  if (!frame || !video || !tile) throw new Error('screen not featured');
  frame.setPointerCapture = () => {};
  await expect.poll(() => frame.clientWidth).toBeGreaterThan(0);
  return { container, frame, video, tile };
}

function transformOf(video: HTMLElement) {
  const match = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(video.style.transform);
  const zoom = video.style.getPropertyValue('--zoom');
  return match && zoom ? { x: Number(match[1]), y: Number(match[2]), zoom: Number(zoom) } : null;
}

function pointer(
  target: Element,
  type: string,
  pointerId: number,
  clientX: number,
  clientY: number,
  pointerType = 'mouse'
) {
  target.dispatchEvent(
    new PointerEvent(type, { pointerId, clientX, clientY, pointerType, button: 0, bubbles: true })
  );
}

test('the wheel zooms a watched screen towards the pointer and a double click resets it', async () => {
  const { frame, video } = await renderWatchedScreen();
  const box = frame.getBoundingClientRect();
  // Mouse events carry whole-pixel coordinates.
  const at = { x: Math.round(box.left + box.width / 4), y: Math.round(box.top + box.height / 4) };

  const wheel = new WheelEvent('wheel', {
    deltaY: -500,
    clientX: at.x,
    clientY: at.y,
    bubbles: true,
    cancelable: true,
  });
  frame.dispatchEvent(wheel);

  expect(wheel.defaultPrevented).toBe(true);
  await expect.poll(() => transformOf(video)?.zoom).toBe(1.5);
  const zoomed = transformOf(video);
  if (!zoomed) throw new Error('not zoomed');
  // The content point under the pointer stays there: centre + pan + offset * zoom = pointer.
  const centreX = box.left + box.width / 2;
  expect(centreX + zoomed.x + (at.x - centreX) * 1.5).toBeCloseTo(at.x, 1);

  frame.dispatchEvent(
    new MouseEvent('dblclick', { clientX: at.x, clientY: at.y, button: 0, bubbles: true })
  );
  await expect.poll(() => video.style.transform).toBe('');
});

test('dragging pans a zoomed screen within its edges', async () => {
  const { frame, video } = await renderWatchedScreen();
  const box = frame.getBoundingClientRect();
  const centre = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  frame.dispatchEvent(
    new MouseEvent('dblclick', { clientX: centre.x, clientY: centre.y, button: 0, bubbles: true })
  );
  await expect.poll(() => transformOf(video)?.zoom).toBe(2);
  const start = transformOf(video);
  if (!start) throw new Error('not zoomed');

  pointer(frame, 'pointerdown', 1, centre.x, centre.y);
  pointer(frame, 'pointermove', 1, centre.x + 40, centre.y - 30);
  await expect.poll(() => transformOf(video)?.y).toBe(start.y - 30);
  expect(transformOf(video)?.x).toBeCloseTo(start.x + 40, 2);

  pointer(frame, 'pointermove', 1, centre.x + 10_000, centre.y);
  pointer(frame, 'pointerup', 1, centre.x + 10_000, centre.y);
  await expect.poll(() => transformOf(video)?.x).toBe(frame.clientWidth / 2);
});
