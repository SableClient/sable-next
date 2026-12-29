import type { CDPSession } from '@vitest/browser-playwright';
import { afterEach, expect, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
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

test('the wrapped controls dock floats inside the stage without reserving space below the video', async () => {
  await page.viewport(402, 874);
  const container = await renderCall(activeCall({ nativeVideo: false }));
  const stage = container.querySelector<HTMLElement>('.stage');
  const controls = container.querySelector<HTMLElement>('.dock .controls');
  const video = container.querySelector<HTMLElement>('.tile .video');
  if (!stage || !controls || !video) throw new Error('call not rendered');

  await expect.poll(() => video.getBoundingClientRect().height).toBeGreaterThan(0);
  const stageBox = stage.getBoundingClientRect();
  const controlsBox = controls.getBoundingClientRect();
  expect(controlsBox.left).toBeGreaterThanOrEqual(stageBox.left);
  expect(controlsBox.right).toBeLessThanOrEqual(stageBox.right);
  expect(controlsBox.bottom).toBeLessThanOrEqual(stageBox.bottom);
  expect(video.getBoundingClientRect().bottom).toBeGreaterThan(controlsBox.top);
});

test('a native camera view on a phone stays clear of the controls dock', async () => {
  await page.viewport(402, 874);
  const container = await renderCall();
  const controls = container.querySelector<HTMLElement>('.dock .controls');
  const video = container.querySelector<HTMLElement>('.tile .video');
  if (!controls || !video) throw new Error('call not rendered');

  await expect.poll(() => video.getBoundingClientRect().height).toBeGreaterThan(0);
  await expect
    .poll(() => controls.getBoundingClientRect().top - video.getBoundingClientRect().bottom)
    .toBeGreaterThanOrEqual(0);
});

test.each([
  [390, 844],
  [360, 800],
])(
  'waking the resting stage at %ix%i leaves stop watching clear of the status without firing hidden controls',
  async (width, height) => {
    await page.viewport(width, height);
    const session = activeCall({
      participants: [{ identity: 'bob', camera: track, microphone: track, screenShare: share }],
      watchedScreenShareIds: [share.id],
    });
    const toggleMicrophone = vi.fn(() => Promise.resolve());
    session.toggleMicrophone = toggleMicrophone;
    const container = await renderCall(session);
    const stage = container.querySelector<HTMLElement>('.stage');
    const status = container.querySelector<HTMLElement>('.status');
    const stop = container.querySelector<HTMLElement>('.stop-watching button');
    if (!stage || !status || !stop) throw new Error('call not rendered');
    const mute = page.getByRole('button', { name: 'Mute microphone', exact: true });
    const touch: CDPSession = cdp();

    async function tapMute(): Promise<void> {
      const box = mute.element().getBoundingClientRect();
      const { left = 0, top = 0 } = window.frameElement?.getBoundingClientRect() ?? {};
      const point = { x: left + box.left + box.width / 2, y: top + box.top + box.height / 2 };
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    }

    stage.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
    await expect.poll(() => stage.classList.contains('resting')).toBe(true);
    const resting = stop.getBoundingClientRect();

    await tapMute();
    await expect.poll(() => stage.classList.contains('resting')).toBe(false);
    expect(toggleMicrophone).not.toHaveBeenCalled();

    const statusBox = status.getBoundingClientRect();
    const stopBox = stop.getBoundingClientRect();
    expect(stopBox.toJSON()).toEqual(resting.toJSON());
    const hit = document.elementFromPoint(
      stopBox.left + stopBox.width / 2,
      stopBox.top + stopBox.height / 2
    );
    expect(hit !== null && stop.contains(hit)).toBe(true);
    expect(
      statusBox.bottom <= stopBox.top ||
        stopBox.bottom <= statusBox.top ||
        statusBox.right <= stopBox.left ||
        stopBox.right <= statusBox.left
    ).toBe(true);

    await tapMute();
    expect(toggleMicrophone).toHaveBeenCalledOnce();
  }
);

test('a portrait camera is letterboxed in a landscape tile', async () => {
  await page.viewport(1200, 800);
  const container = await renderCall(activeCall({ nativeVideo: false }));
  container.style.width = '1000px';
  const video = container.querySelector<HTMLVideoElement>('.tile video');
  if (!video) throw new Error('camera not shown');

  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [90, 160];
  canvas.getContext('2d')?.fillRect(0, 0, 1, 1);
  video.srcObject = canvas.captureStream();

  await expect.poll(() => getComputedStyle(video).objectFit).toBe('contain');
});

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

test('a zoomed screen grows the video itself so adaptive stream asks for a sharper layer', async () => {
  const { frame, video } = await renderWatchedScreen();
  const box = frame.getBoundingClientRect();
  frame.dispatchEvent(
    new MouseEvent('dblclick', {
      clientX: box.left + box.width / 2,
      clientY: box.top + box.height / 2,
      button: 0,
      bubbles: true,
    })
  );
  await expect.poll(() => video.clientWidth).toBeCloseTo(frame.clientWidth * 2, 0);
  expect(video.clientHeight).toBeCloseTo(frame.clientHeight * 2, 0);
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

test('a pinch zooms a screen without revealing the tile controls, and a double tap resets it', async () => {
  const { frame, video, tile } = await renderWatchedScreen();
  const box = frame.getBoundingClientRect();
  const y = box.top + box.height / 2;
  const left = box.left + box.width / 2 - 50;
  const right = box.left + box.width / 2 + 50;

  pointer(frame, 'pointerdown', 1, left, y, 'touch');
  pointer(frame, 'pointerdown', 2, right, y, 'touch');
  pointer(frame, 'pointermove', 1, left - 50, y, 'touch');
  pointer(frame, 'pointermove', 2, right + 50, y, 'touch');
  pointer(frame, 'pointerup', 1, left - 50, y, 'touch');
  pointer(frame, 'pointerup', 2, right + 50, y, 'touch');

  await expect.poll(() => transformOf(video)?.zoom).toBe(2);
  expect(tile.classList.contains('revealed')).toBe(false);

  for (const id of [3, 4]) {
    pointer(frame, 'pointerdown', id, left, y, 'touch');
    pointer(frame, 'pointerup', id, left, y, 'touch');
  }
  await expect.poll(() => video.style.transform).toBe('');
});

test('zoom buttons and arrow keys zoom and pan a featured screen only', async () => {
  const { container, video, tile } = await renderWatchedScreen();
  const zoomIn = tile.querySelector<HTMLButtonElement>('button[aria-label="Zoom in"]');
  if (!zoomIn) throw new Error('no zoom button');
  expect(container.querySelectorAll('button[aria-label="Zoom in"]')).toHaveLength(1);

  zoomIn.click();
  await expect.poll(() => transformOf(video)?.zoom).toBe(1.25);

  const frame = tile.querySelector<HTMLElement>('.zoom-frame');
  if (!frame) throw new Error('no zoom frame');
  expect(frame.getAttribute('tabindex')).toBe('0');
  expect(frame.getAttribute('aria-label')).toMatch(/^bob’s screen\./);
  frame.focus();
  await userEvent.keyboard('{ArrowLeft}');
  await expect.poll(() => transformOf(video)?.x).toBe(40);
  await userEvent.keyboard('+');
  await expect.poll(() => transformOf(video)?.zoom).toBeCloseTo(1.5625, 4);
  await userEvent.keyboard('0');
  await expect.poll(() => video.style.transform).toBe('');

  zoomIn.focus();
  await userEvent.keyboard('+');
  expect(video.style.transform).toBe('');

  zoomIn.click();
  await expect.poll(() => transformOf(video)?.zoom).toBe(1.25);

  const reset = tile.querySelector<HTMLButtonElement>('button[aria-label="Reset view"]');
  reset?.click();
  await expect.poll(() => video.style.transform).toBe('');
});

test('a zoomed screen on a phone keeps its controls clear of stop watching', async () => {
  const { tile, video } = await renderWatchedScreen(390, 844);
  tile.querySelector<HTMLButtonElement>('button[aria-label="Zoom in"]')?.click();
  await expect.poll(() => transformOf(video)?.zoom).toBe(1.25);

  const actions = tile.querySelector<HTMLElement>('.actions')?.getBoundingClientRect();
  const stop = tile.querySelector<HTMLElement>('.stop-watching')?.getBoundingClientRect();
  if (!actions || !stop) throw new Error('tile controls missing');
  expect(stop.right <= actions.left || actions.bottom <= stop.top).toBe(true);
});
