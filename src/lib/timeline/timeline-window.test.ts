// @vitest-environment happy-dom

import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import {
  TimelineWindow,
  recallTimelineView,
  rememberTimelineView,
  type Measured,
  type TimelineRow,
  type TimelineWindowState,
} from './timeline-window';

const windows: TimelineWindow<number>[] = [];
type Fixture = ReturnType<typeof fixture>;

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  for (const window of windows.splice(0)) window.destroy();
  vi.useRealTimers();
  document.body.replaceChildren();
});

function entries(count: number) {
  return Array.from({ length: count }, (_, value) => ({ key: String(value), value }));
}

function fixture(
  heightForRow?: (value: number) => number,
  estimateForRow?: (value: number) => number | undefined,
  canFollowLatest?: () => boolean,
  sizes?: Map<string, Measured>
) {
  let rowHeight = 50;
  let viewportHeight = 300;
  const size = (value: number) => heightForRow?.(value) ?? rowHeight;
  const viewport = document.createElement('div');
  const canvas = document.createElement('div');
  const content = document.createElement('div');
  viewport.append(canvas);
  canvas.append(content);
  document.body.append(viewport);
  Object.defineProperties(viewport, {
    clientHeight: { get: () => viewportHeight },
    scrollHeight: {
      get: () => Math.max(Number.parseFloat(canvas.style.height) || 0, viewportHeight),
    },
  });
  viewport.getBoundingClientRect = () => new DOMRect(0, 0, 300, viewportHeight);
  let measuredHeight = 0;
  const contentHeight = () => (heightForRow ? measuredHeight : content.children.length * rowHeight);
  content.getBoundingClientRect = () => new DOMRect(0, 0, 300, contentHeight());
  const contentTop = () =>
    (Number.parseFloat(canvas.style.height) || 0) -
    Number.parseFloat(content.style.bottom || '0') -
    contentHeight();
  let pause: Promise<void> | undefined;
  let omittedKey: string | undefined;
  const render = vi.fn(async (rows: readonly TimelineRow<number>[]) => {
    if (pause) await pause;
    const existing = new Map(
      Array.from(content.children).map((node) => [
        (node as HTMLElement).dataset.timelineKey,
        node as HTMLElement,
      ])
    );
    measuredHeight = 0;
    const nodes = rows
      .filter((row) => row.key !== omittedKey)
      .map((row, index) => {
        const measuredTop = measuredHeight;
        measuredHeight += size(row.value);
        const node = existing.get(row.key) ?? document.createElement('button');
        if (!existing.has(row.key)) node.textContent = row.key;
        node.dataset.timelineKey = row.key;
        node.getBoundingClientRect = () =>
          new DOMRect(
            0,
            contentTop() + (heightForRow ? measuredTop : index * rowHeight) - viewport.scrollTop,
            300,
            size(row.value)
          );
        return node;
      });
    for (const node of Array.from(content.children)) {
      if (!nodes.includes(node as HTMLElement)) node.remove();
    }
    nodes.forEach((node, index) => {
      if (content.children[index] !== node)
        content.insertBefore(node, content.children[index] ?? null);
    });
  });
  const onChange = vi.fn<(state: TimelineWindowState) => void>();
  const onScroll = vi.fn();
  const window = new TimelineWindow({
    viewport,
    canvas,
    content,
    render,
    onChange,
    onScroll,
    estimateSize: estimateForRow,
    canFollowLatest,
    sizes,
  });
  windows.push(window);
  return {
    window,
    omitRow: (key: string) => {
      omittedKey = key;
      Array.from(content.children)
        .find((node) => (node as HTMLElement).dataset.timelineKey === key)
        ?.remove();
    },
    viewport,
    content,
    render,
    onChange,
    onScroll,
    keys: () =>
      Array.from(content.children).map((node) => (node as HTMLElement).dataset.timelineKey),
    resizeViewport: (height: number, notify = true) => {
      viewportHeight = height;
      viewport.scrollTop = Math.max(
        0,
        Math.min(viewport.scrollTop, viewport.scrollHeight - height)
      );
      if (notify) document.dispatchEvent(new Event('visibilitychange'));
    },
    resize: (height: number) => {
      rowHeight = height;
      document.dispatchEvent(new Event('visibilitychange'));
    },
    pause: () => {
      let resolve!: () => void;
      pause = new Promise<void>((done) => {
        resolve = done;
      });
      return () => {
        pause = undefined;
        resolve();
      };
    },
  };
}

test('a jump that clamps to the end re-pins when the offset rounds down to a whole pixel', async () => {
  const { window, viewport, resizeViewport } = fixture();
  await window.update(entries(10));
  viewport.scrollTop = 0;
  viewport.dispatchEvent(new Event('scroll'));
  await vi.advanceTimersByTimeAsync(200);
  resizeViewport(300.25, false);
  let offset = viewport.scrollTop;
  Object.defineProperty(viewport, 'scrollTop', {
    get: () => offset,
    set: (value: number) => {
      offset = Math.floor(value);
    },
  });
  await window.jumpTo('9', 'start');
  expect(viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop).toBeGreaterThan(0.5);
  expect(window.state.pinned).toBe(true);
});

test('the end of a historical snapshot preserves the reader when newer pages append', async () => {
  const { window, content } = fixture(undefined, undefined, () => false);
  await window.update(entries(2));
  await window.jumpTo('1', 'center');
  expect(window.state.pinned).toBe(false);
  const row = () => {
    const node = content.querySelector<HTMLElement>('[data-timeline-key="1"]');
    if (!node) throw new Error('Missing reader anchor');
    return node;
  };
  const top = row().getBoundingClientRect().top;
  await window.update(entries(20));
  expect(row().getBoundingClientRect().top).toBe(top);
  expect(window.state.pinned).toBe(false);
});

test.each([
  { height: 400, touching: false },
  { height: 600, touching: false },
  { height: 400, touching: true },
  { height: 600, touching: true },
])(
  'expanding the viewport to $height restores bottom state without a gap (touching: $touching)',
  async ({ height, touching }) => {
    const { window, viewport, content, resizeViewport } = fixture();
    await window.update(entries(10));
    viewport.scrollTop = 100;
    viewport.dispatchEvent(new Event('scroll'));
    await vi.advanceTimersByTimeAsync(200);
    expect(window.state.pinned).toBe(false);
    if (touching) viewport.dispatchEvent(new Event('touchstart'));
    let offset = viewport.scrollTop;
    const writes = vi.fn((value: number) => {
      offset = value;
    });
    Object.defineProperty(viewport, 'scrollTop', { get: () => offset, set: writes });
    resizeViewport(height);
    await vi.advanceTimersByTimeAsync(200);
    expect(window.state.pinned).toBe(true);
    expect(viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop).toBe(0);
    expect(content.lastElementChild?.getBoundingClientRect().bottom).toBe(height);
    expect(writes).toHaveBeenCalledTimes(1);
  }
);

test('expanding the viewport before reaching latest preserves the reader', async () => {
  const { window, content, resizeViewport } = fixture();
  await window.update(entries(100));
  await window.jumpTo('20', 'start');
  const anchor = content.querySelector('[data-timeline-key="20"]');
  if (!anchor) throw new Error('missing reader anchor');
  const top = anchor.getBoundingClientRect().top;
  resizeViewport(600);
  expect(window.state.pinned).toBe(false);
  expect(anchor.getBoundingClientRect().top).toBe(top);
});

test.each(['scroll', 'layout'] as const)(
  'returning from bottom overscroll stays pinned during %s',
  async (notification) => {
    const { window, viewport } = fixture();
    await window.update(entries(10));
    const bottom = viewport.scrollHeight - viewport.clientHeight;
    let offset = bottom;
    const writes = vi.fn((value: number) => {
      offset = value;
    });
    Object.defineProperty(viewport, 'scrollTop', { get: () => offset, set: writes });
    viewport.dispatchEvent(new Event('touchstart'));
    for (const offset of [bottom + 80, bottom + 40, bottom]) {
      viewport.scrollTop = offset;
      if (notification === 'layout') document.dispatchEvent(new Event('visibilitychange'));
      viewport.dispatchEvent(new Event('scroll'));
      expect(window.state.pinned).toBe(true);
    }
    expect(writes).toHaveBeenCalledTimes(3);
    viewport.dispatchEvent(new TouchEvent('touchend', { touches: [] }));
    await vi.advanceTimersByTimeAsync(200);
    expect(window.state.pinned).toBe(true);
    viewport.scrollTop = bottom - 20;
    viewport.dispatchEvent(new Event('scroll'));
    expect(window.state.pinned).toBe(false);
  }
);

test.each(['wheel', 'keydown'])(
  'upward %s without movement keeps following latest',
  async (type) => {
    const { window, viewport, keys } = fixture();
    await window.update(entries(10));
    viewport.dispatchEvent(
      type === 'wheel'
        ? new WheelEvent('wheel', { deltaY: -20 })
        : new KeyboardEvent('keydown', { key: 'ArrowUp' })
    );
    expect(window.state.pinned).toBe(true);
    await window.update(entries(11));
    await vi.advanceTimersByTimeAsync(200);
    expect(keys()).toContain('10');
    expect(viewport.scrollTop).toBe(viewport.scrollHeight - viewport.clientHeight);
    expect(window.state.pinned).toBe(true);
  }
);

test.each(['scroll', 'layout'])(
  'fractional scrolling preserves movement during %s',
  async (notification) => {
    const { window, viewport } = fixture();
    await window.update(entries(10));
    const bottom = viewport.scrollHeight - viewport.clientHeight;
    viewport.dispatchEvent(new Event('touchstart'));
    for (const direction of [-1, 1]) {
      for (let step = 0; step < 8; step++) {
        viewport.scrollTop += direction * 0.25;
        if (notification === 'layout') document.dispatchEvent(new Event('visibilitychange'));
        viewport.dispatchEvent(new Event('scroll'));
      }
      expect(window.state.pinned).toBe(direction === 1);
    }
    viewport.dispatchEvent(new TouchEvent('touchend', { touches: [] }));
    await vi.advanceTimersByTimeAsync(200);
    expect(viewport.scrollTop).toBe(bottom);
    expect(window.state.pinned).toBe(true);
  }
);

test.each(['touchend', 'touchcancel'])(
  'a stopped %s still releases queued updates',
  async (type) => {
    const { window, viewport, content, keys } = fixture();
    await window.update(entries(100));
    await window.jumpTo('50', 'start');
    const row = content.querySelector('[data-timeline-key="50"]');
    if (!row) throw new Error('missing touched row');
    row.dispatchEvent(new Event('touchstart', { bubbles: true }));
    viewport.scrollTop += 20;
    viewport.dispatchEvent(new Event('scroll'));
    const offset = viewport.scrollTop;
    const top = row.getBoundingClientRect().top;
    const updated = entries(100).filter((entry) => entry.key !== '30');
    await window.update(updated);
    expect(keys()).toContain('30');
    row.addEventListener(type, (event) => {
      event.stopPropagation();
    });
    row.dispatchEvent(new TouchEvent(type, { bubbles: true, touches: [] }));
    await vi.advanceTimersByTimeAsync(200);
    expect(window.state.scrolling).toBe(false);
    expect(keys()).not.toContain('30');
    expect(row.getBoundingClientRect().top).toBe(top);
    expect(viewport.scrollTop).toBe(offset - 50);
  }
);

test.each([50, 300, 600])(
  'centering a message of height %s keeps its beginning visible',
  async (height) => {
    const { window, content } = fixture((value) => (value === 50 ? height : 50));
    await window.update(entries(100));
    expect(await window.jumpTo('50', 'center')).toBe(true);
    const row = content.querySelector('[data-timeline-key="50"]');
    if (!row) throw new Error('missing target row');
    expect(row.getBoundingClientRect().top).toBe(Math.max(0, (300 - height) / 2));
  }
);

test.each([
  { pinned: true, inRange: true },
  { pinned: true, inRange: false },
  { pinned: false, inRange: true },
  { pinned: false, inRange: false },
])(
  'a missing jump target preserves the reader (pinned: $pinned, in range: $inRange)',
  async ({ pinned, inRange }) => {
    const { window, viewport, content, keys, omitRow } = fixture();
    await window.update(entries(1000));
    if (!pinned) await window.jumpTo('500', 'start');
    const target = inRange ? (pinned ? '950' : '480') : '20';
    omitRow(target);
    const before = window.state;
    const previousKeys = keys();
    const offset = viewport.scrollTop;
    const anchorKey = pinned ? '995' : '500';
    const anchor = content.querySelector(`[data-timeline-key="${anchorKey}"]`);
    if (!anchor) throw new Error('missing reader anchor');
    const top = anchor.getBoundingClientRect().top;
    expect(await window.jumpTo(target)).toBe(false);
    expect(window.state).toEqual(before);
    expect(keys()).toEqual(previousKeys);
    expect(viewport.scrollTop).toBe(offset);
    expect(
      content.querySelector(`[data-timeline-key="${anchorKey}"]`)?.getBoundingClientRect().top
    ).toBe(top);
  }
);

test('a queued scroll re-pins after a resize clamps back to the previous offset', async () => {
  const { window, viewport, resizeViewport } = fixture();
  await window.update(entries(10));
  await window.jumpTo('0', 'start');
  expect(window.state.pinned).toBe(false);
  expect(viewport.scrollTop).toBe(0);
  viewport.scrollTop = 1;
  resizeViewport(600, false);
  expect(viewport.scrollTop).toBe(0);
  viewport.dispatchEvent(new Event('scroll'));
  expect(window.state.pinned).toBe(true);
});

test('a held touch keeps the latest rendered window bottom-aligned after its rows shrink', async () => {
  const { window, viewport, content, resize } = fixture();
  await window.update(entries(1_000));
  viewport.dispatchEvent(new Event('touchstart'));
  resize(25);
  expect(window.state.pinned).toBe(true);
  expect(content.lastElementChild?.getBoundingClientRect().bottom).toBe(
    viewport.getBoundingClientRect().bottom
  );
});

test('a keyboard viewport shrink keeps the latest row at the bottom during an active touch', async () => {
  const { window, viewport, content, resizeViewport } = fixture();
  await window.update(entries(1_000));
  viewport.dispatchEvent(new Event('touchstart'));
  resizeViewport(200);

  expect(window.state.pinned).toBe(true);
  expect(content.lastElementChild?.getBoundingClientRect().bottom).toBe(
    viewport.getBoundingClientRect().bottom
  );
});

test('a keyboard shrink during the bounce back from overscrolling past the end keeps following latest', async () => {
  const { window, viewport, content, resizeViewport } = fixture();
  await window.update(entries(1_000));
  const end = viewport.scrollHeight - viewport.clientHeight;
  viewport.scrollTop = end + 100;
  viewport.dispatchEvent(new Event('scroll'));
  viewport.scrollTop = end + 50;
  viewport.dispatchEvent(new Event('scroll'));
  resizeViewport(200);
  viewport.scrollTop = end + 45;
  viewport.dispatchEvent(new Event('scroll'));
  viewport.scrollTop = end;
  viewport.dispatchEvent(new Event('scroll'));
  expect(window.state.pinned).toBe(true);

  await vi.advanceTimersByTimeAsync(200);
  expect(window.state.pinned).toBe(true);
  expect(content.lastElementChild?.getBoundingClientRect().bottom).toBe(
    viewport.getBoundingClientRect().bottom
  );
});

test('backgrounding an interrupted touch settles queued updates without moving the reader', async () => {
  const { window, viewport, content } = fixture();
  await window.update(entries(100));
  await window.jumpTo('50', 'start');
  const anchor = content.querySelector<HTMLElement>('[data-timeline-key="50"]');
  if (!anchor) throw new Error('missing reader anchor');
  const top = anchor.getBoundingClientRect().top;

  viewport.dispatchEvent(new Event('touchstart'));
  const queued = entries(100);
  queued.splice(40, 0, { key: 'queued', value: 100 });
  await window.update(queued);
  expect(content.querySelector('[data-timeline-key="queued"]')).toBeNull();

  const visibility = vi.spyOn(document, 'visibilityState', 'get');
  try {
    visibility.mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(200);

    expect(content.querySelector('[data-timeline-key="queued"]')).not.toBeNull();
    expect(anchor.getBoundingClientRect().top).toBe(top);
    expect(window.state.scrolling).toBe(false);
  } finally {
    visibility.mockRestore();
  }
});

test('layout preserves scrolling before the native scroll event arrives', async () => {
  const { window, viewport, content, resize } = fixture();
  await window.update(entries(1000));
  await window.jumpTo('500', 'start');
  await vi.advanceTimersByTimeAsync(200);
  const anchor = content.querySelector<HTMLElement>('[data-timeline-key="500"]');
  if (!anchor) throw new Error('Missing reader anchor');
  const top = anchor.getBoundingClientRect().top;

  viewport.scrollTop -= 45;
  resize(50);

  expect(anchor.getBoundingClientRect().top).toBe(top + 45);
});

test('an idle pinned layout stays at latest when rows resize before a scroll event', async () => {
  const { window, viewport, content, resize } = fixture();
  await window.update(entries(1000));
  viewport.scrollTop -= 0.75;

  resize(25);

  expect(window.state.pinned).toBe(true);
  expect(content.lastElementChild?.getBoundingClientRect().bottom).toBe(viewport.clientHeight);
});

test('a subpixel native bottom still follows an appended message', async () => {
  const { window, viewport } = fixture();
  await window.update(entries(10));
  const bottom = viewport.scrollHeight - viewport.clientHeight;

  viewport.scrollTop = bottom - 100;
  viewport.dispatchEvent(new Event('scroll'));
  expect(window.state.pinned).toBe(false);

  viewport.scrollTop = bottom - 0.75;
  viewport.dispatchEvent(new Event('scroll'));
  expect(window.state.pinned).toBe(true);
  await window.update(entries(11));
  await vi.advanceTimersByTimeAsync(200);

  expect(window.state.pinned).toBe(true);
  expect(viewport.scrollTop).toBe(viewport.scrollHeight - viewport.clientHeight);
});

test('an external input restores a pinned timeline before its native scroll event', async () => {
  const { window, viewport } = fixture();
  await window.update(entries(10));
  const bottom = viewport.scrollHeight - viewport.clientHeight;
  const composer = document.createElement('textarea');
  document.body.append(composer);

  viewport.scrollTop = bottom - 6;
  composer.dispatchEvent(new Event('input', { bubbles: true }));
  viewport.dispatchEvent(new Event('scroll'));

  expect(window.state.pinned).toBe(true);
  expect(viewport.scrollTop).toBe(bottom);
});

test.each([
  { pinned: false, active: false },
  { pinned: true, active: true },
])(
  'an external input does not change an unpinned or active timeline',
  async ({ pinned, active }) => {
    const { window, viewport } = fixture();
    await window.update(entries(10));
    if (!pinned) {
      viewport.scrollTop -= 50;
      viewport.dispatchEvent(new Event('scroll'));
      await vi.advanceTimersByTimeAsync(200);
    }
    if (active) viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: 20 }));
    const composer = document.createElement('textarea');
    document.body.append(composer);
    const offset = viewport.scrollTop;

    composer.dispatchEvent(new Event('input', { bubbles: true }));

    expect(window.state.pinned).toBe(pinned);
    expect(viewport.scrollTop).toBe(offset);
  }
);

test.each(['scroll', 'layout'])(
  'opening the keyboard preserves bottom following during %s',
  async (notification) => {
    const { window, viewport, resizeViewport } = fixture();
    await window.update(entries(10));
    viewport.dispatchEvent(new Event('pointerdown'));
    resizeViewport(200, false);
    viewport.scrollTop += 50;
    if (notification === 'layout') document.dispatchEvent(new Event('visibilitychange'));
    viewport.dispatchEvent(new Event('scroll'));
    expect(window.state.pinned).toBe(true);
    await vi.advanceTimersByTimeAsync(200);
    expect(viewport.scrollTop).toBe(viewport.scrollHeight - viewport.clientHeight);
    expect(window.state.pinned).toBe(true);
  }
);

test.each([
  { pinned: true, delta: 50, notification: 'scroll' },
  { pinned: true, delta: -50, notification: 'scroll' },
  { pinned: false, delta: 50, notification: 'scroll' },
  { pinned: false, delta: -50, notification: 'scroll' },
  { pinned: true, delta: 50, notification: 'layout' },
  { pinned: true, delta: -50, notification: 'layout' },
  { pinned: false, delta: 50, notification: 'layout' },
  { pinned: false, delta: -50, notification: 'layout' },
])(
  'keyboard resizing respects touch direction (pinned: $pinned, delta: $delta, $notification)',
  async ({ pinned, delta, notification }) => {
    const { window, viewport, content, resizeViewport, render } = fixture();
    await window.update(entries(100));
    if (!pinned) await window.jumpTo('50', 'start');
    viewport.dispatchEvent(new Event('touchstart'));
    resizeViewport(200, false);
    viewport.scrollTop += delta;
    if (notification === 'layout') document.dispatchEvent(new Event('visibilitychange'));
    viewport.dispatchEvent(new Event('scroll'));
    const following = pinned && delta > 0;
    expect(window.state.pinned).toBe(following);
    const anchorKey = String(window.state.firstVisible);
    const anchor = content.querySelector(`[data-timeline-key="${anchorKey}"]`);
    if (!anchor) throw new Error('missing reader anchor');
    const top = anchor.getBoundingClientRect().top;
    const renders = render.mock.calls.length;
    await window.update(entries(101));
    await vi.advanceTimersByTimeAsync(200);
    expect(render).toHaveBeenCalledTimes(renders);
    viewport.dispatchEvent(new TouchEvent('touchend', { touches: [] }));
    await vi.advanceTimersByTimeAsync(200);
    expect(window.state.pinned).toBe(following);
    if (following) {
      expect(viewport.scrollTop).toBe(viewport.scrollHeight - viewport.clientHeight);
    } else {
      expect(
        content.querySelector(`[data-timeline-key="${anchorKey}"]`)?.getBoundingClientRect().top
      ).toBe(top);
    }
  }
);

test('touch interrupts a pending latest jump during keyboard resize and an incoming update', async () => {
  const { window, viewport, content, pause, resizeViewport } = fixture();
  await window.update(entries(1000));
  await window.jumpTo('20', 'start');
  const release = pause();
  const jump = window.jumpTo(null, 'start', true);
  viewport.dispatchEvent(new Event('touchstart'));
  viewport.scrollTop += 50;
  viewport.dispatchEvent(new Event('scroll'));
  resizeViewport(200);
  await window.update(entries(1001));
  release();
  expect(await jump).toBe(false);
  expect(window.state.pinned).toBe(false);
  const anchorKey = String(window.state.firstVisible);
  const anchor = content.querySelector(`[data-timeline-key="${anchorKey}"]`);
  if (!anchor) throw new Error('missing reader anchor');
  const top = anchor.getBoundingClientRect().top;
  viewport.dispatchEvent(new TouchEvent('touchend', { touches: [] }));
  await vi.advanceTimersByTimeAsync(200);
  expect(window.state.pinned).toBe(false);
  expect(
    content.querySelector(`[data-timeline-key="${anchorKey}"]`)?.getBoundingClientRect().top
  ).toBe(top);
});

test.each([0, 2])(
  'a room with %s messages stays at latest when it fills with the keyboard open',
  async (count) => {
    const { window, viewport, resizeViewport, content } = fixture();
    await window.update(entries(count));
    resizeViewport(200);
    await window.update(entries(1000));
    expect(window.state.pinned).toBe(true);
    expect(window.state.lastVisible).toBe(999);
    expect(viewport.scrollTop).toBe(viewport.scrollHeight - viewport.clientHeight);
    expect(content.children.length).toBeLessThanOrEqual(80);
    resizeViewport(300);
    expect(window.state.pinned).toBe(true);
    expect(viewport.scrollTop).toBe(viewport.scrollHeight - viewport.clientHeight);
  }
);

test.each(['update', 'resize'])(
  'content shrinking to fit restores bottom following after %s',
  async (change) => {
    const { window, viewport, content, resize } = fixture();
    await window.update(entries(10));
    await window.jumpTo('0', 'start');
    expect(window.state.pinned).toBe(false);
    if (change === 'update') await window.update(entries(2));
    else resize(10);
    expect(viewport.scrollHeight).toBe(viewport.clientHeight);
    expect(viewport.scrollTop).toBe(0);
    expect(window.state.pinned).toBe(true);
    expect(content.lastElementChild?.getBoundingClientRect().bottom).toBe(viewport.clientHeight);
  }
);

test.each(['missing', 'removed', 'unrendered'])(
  'a $0 jump target preserves the held gesture and queued update',
  async (target) => {
    const { window, viewport, render, omitRow } = fixture();
    await window.update(entries(100));
    viewport.dispatchEvent(new Event('touchstart'));
    const queued = target === 'removed' ? entries(99) : entries(101);
    if (target !== 'unrendered') await window.update(queued);
    else omitRow('99');
    const before = window.state;
    const offset = viewport.scrollTop;
    const renders = render.mock.calls.length;
    expect(await window.jumpTo(target === 'missing' ? 'missing' : '99')).toBe(false);
    expect(window.state).toEqual(before);
    expect(viewport.scrollTop).toBe(offset);
    await vi.advanceTimersByTimeAsync(200);
    expect(render).toHaveBeenCalledTimes(renders);
    viewport.dispatchEvent(new TouchEvent('touchend', { touches: [] }));
    await vi.advanceTimersByTimeAsync(200);
    expect(window.state.scrolling).toBe(false);
    if (target !== 'unrendered') expect(render.mock.calls.length).toBeGreaterThan(renders);
  }
);

test('a jump can target a message in a queued update', async () => {
  const { window, viewport } = fixture();
  await window.update(entries(100));
  viewport.dispatchEvent(new Event('touchstart'));
  await window.update(entries(101));
  expect(await window.jumpTo('100')).toBe(true);
  expect(window.state.lastVisible).toBe(100);
});

test.each([false, true])(
  'a seek during an incoming render fills the destination (touch held: %s)',
  async (touching) => {
    const { window, viewport, pause } = fixture();
    await window.update(entries(1000));
    const release = pause();
    const update = window.update(entries(1001));
    if (touching) viewport.dispatchEvent(new Event('touchstart'));
    viewport.scrollTop = 0;
    viewport.dispatchEvent(new Event('scroll'));
    release();
    await update;
    await vi.advanceTimersByTimeAsync(0);
    expect(window.state.firstVisible).toBe(0);
  }
);

test('renders a bounded latest window and jumps to a stable key', async () => {
  const { window, keys } = fixture();
  await window.update(entries(1000));
  expect(keys()).toHaveLength(20);
  expect(keys().at(-1)).toBe('999');
  expect(await window.jumpTo('20')).toBe(true);
  expect(keys()).toContain('20');
  expect(window.state.pinned).toBe(false);
  expect(await window.jumpTo('missing')).toBe(false);
  await window.jumpTo(null);
  expect(keys().at(-1)).toBe('999');
  expect(window.state.pinned).toBe(true);
});

test('opens on the latest rows that fill two viewports', async () => {
  const { window, keys, resizeViewport } = fixture();
  resizeViewport(1000, false);
  await window.update(entries(1000));
  expect(keys()).toHaveLength(28);
  expect(keys().at(-1)).toBe('999');
});

test('a window on a shared size map starts from the heights an earlier one measured', async () => {
  const sizes = new Map<string, Measured>();
  const first = fixture(undefined, undefined, undefined, sizes);
  first.resizeViewport(1000, false);
  await first.window.update(entries(1000));
  first.window.destroy();
  expect(sizes.size).toBe(28);

  const second = fixture(undefined, undefined, undefined, sizes);
  second.resizeViewport(1000, false);
  await second.window.update(entries(1000));
  expect(second.keys()).toHaveLength(40);
});

test('a new message keeps the row objects of rows that did not change', async () => {
  const { window, render } = fixture();
  await window.update(entries(100));
  const before = render.mock.lastCall?.[0] ?? [];
  await window.update(entries(101));
  const after = render.mock.lastCall?.[0] ?? [];
  expect(after[0]).toBe(before[0]);
  expect(after.at(-2)).toBe(before.at(-1));
});

test('a message at latest keeps the rows a settled window already dropped', async () => {
  const { window, viewport, keys } = fixture();
  await window.update(entries(1000));
  viewport.dispatchEvent(new Event('scrollend'));
  await vi.advanceTimersByTimeAsync(200);
  const settled = keys();
  expect(settled.length).toBeLessThan(80);

  await window.update(entries(1001));

  expect(keys()[0]).toBe(settled[0]);
  expect(keys().at(-1)).toBe('1000');
});

test('a distant smooth jump animates the last viewport into its rendered destination', async () => {
  const { window, viewport } = fixture();
  const animate = vi.spyOn(viewport, 'scrollTo').mockImplementation(() => {});
  await window.update(entries(1000));
  await window.jumpTo('20');
  await window.jumpTo(null, 'start', true);
  const end = viewport.scrollHeight - viewport.clientHeight;
  expect(viewport.scrollTop).toBe(end - viewport.clientHeight);
  expect(animate).toHaveBeenCalledExactlyOnceWith({ top: end, behavior: 'smooth' });
  expect(window.state.firstVisible).toBeGreaterThan(900);
});

test('a smooth jump to a row that cannot leave the latest position keeps following', async () => {
  const { window } = fixture();
  await window.update(entries(1000));
  expect(await window.jumpTo('998', 'center', true)).toBe(true);
  await vi.advanceTimersByTimeAsync(200);
  expect(window.state.pinned).toBe(true);
  await window.update(entries(1001));
  expect(window.state.lastVisible).toBe(1000);
});

test('continuous upward scrolling reaches older rows whose measured heights exceed estimates', async () => {
  const { window, viewport } = fixture((value) => (value < 900 ? 200 : 20));
  await window.update(entries(1000));
  viewport.dispatchEvent(new Event('touchstart'));
  for (let step = 0; step < 800; step++) {
    viewport.scrollTop = Math.max(0, viewport.scrollTop - 250);
    viewport.dispatchEvent(new Event('scroll'));
    await vi.advanceTimersByTimeAsync(0);
    if (window.state.firstVisible === 0) break;
  }
  expect(window.state.firstVisible).toBe(0);
});

test('reversing upward after a resize restores older content without correcting the downward drag', async () => {
  const { window, viewport, content, resize } = fixture();
  await window.update(entries(100));
  await window.jumpTo('0', 'start');
  let offset = viewport.scrollTop;
  const writes = vi.fn((value: number) => {
    offset = value;
  });
  Object.defineProperty(viewport, 'scrollTop', { get: () => offset, set: writes });
  const scroll = async (delta: number) => {
    offset = Math.max(0, offset + delta);
    viewport.dispatchEvent(new Event('scroll'));
    await vi.advanceTimersByTimeAsync(0);
  };
  viewport.dispatchEvent(new Event('touchstart'));
  await scroll(400);
  resize(200);
  expect(writes).not.toHaveBeenCalled();
  const anchor = content.querySelector<HTMLElement>(
    `[data-timeline-key="${window.state.firstVisible}"]`
  );
  if (!anchor) throw new Error('missing visible anchor');
  const top = anchor.getBoundingClientRect().top;
  await scroll(-100);
  expect(writes).toHaveBeenCalled();
  expect(anchor.getBoundingClientRect().top - top).toBe(100);
  for (let step = 0; step < 20 && window.state.firstVisible !== 0; step++) await scroll(-200);
  expect(window.state.firstVisible).toBe(0);
});

test('fractional row heights keep the pinned content exactly at the viewport bottom', async () => {
  const { window, content, resize } = fixture();
  resize(50.13);
  await window.update(entries(100));
  expect(content.lastElementChild?.getBoundingClientRect().bottom).toBeCloseTo(300, 5);
  resize(50.27);
  expect(content.lastElementChild?.getBoundingClientRect().bottom).toBeCloseTo(300, 5);
});

test('coalesces updates during a gesture until scrolling has settled', async () => {
  const { window, viewport, keys, render } = fixture();
  await window.update(entries(100));
  viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -20 }));
  await window.update(entries(101));
  await window.update(entries(102));
  expect(render).toHaveBeenCalledTimes(1);
  expect(keys()).not.toContain('101');
  await vi.advanceTimersByTimeAsync(160);
  expect(keys()).toContain('101');
  expect(window.state.scrolling).toBe(false);
});

test('an upward wheel gesture in a room that fits keeps following latest', async () => {
  const { window, viewport } = fixture();
  await window.update(entries(2));
  viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -200 }));
  await window.update(entries(20));
  await vi.advanceTimersByTimeAsync(160);
  expect(window.state.pinned).toBe(true);
  expect(viewport.scrollTop).toBe(viewport.scrollHeight - viewport.clientHeight);
});

test('a scrollbar jump outside the rendered range fills the destination', async () => {
  const { window, viewport } = fixture();
  await window.update(entries(1000));
  viewport.scrollTop = 0;
  viewport.dispatchEvent(new Event('scroll'));
  await vi.advanceTimersByTimeAsync(0);
  expect(window.state.firstVisible).toBe(0);
});

test('a scrollbar seek retains focused content outside the destination', async () => {
  const { window, viewport, content } = fixture();
  await window.update(entries(1000));
  const focused = content.lastElementChild as HTMLElement;
  focused.focus();
  viewport.scrollTop = 0;
  viewport.dispatchEvent(new Event('scroll'));
  await vi.advanceTimersByTimeAsync(0);
  expect(document.activeElement).toBe(focused);
  expect(window.state.firstVisible).toBe(0);
});

test('a scrollbar seek retains selected content outside the destination', async () => {
  const { window, viewport, content } = fixture();
  await window.update(entries(1000));
  const selected = content.lastElementChild as HTMLElement;
  const range = document.createRange();
  range.selectNodeContents(selected);
  const selection = document.getSelection();
  if (!selection) throw new Error('missing selection');
  selection.removeAllRanges();
  selection.addRange(range);
  viewport.scrollTop = 0;
  viewport.dispatchEvent(new Event('scroll'));
  await vi.advanceTimersByTimeAsync(0);
  expect(content.contains(selected)).toBe(true);
  expect(selection.toString()).toBe('999');
  expect(window.state.firstVisible).toBe(0);
});

test('applies the newest update that arrives during a render', async () => {
  const { window, pause, keys } = fixture();
  const release = pause();
  const first = window.update(entries(100));
  const second = window.update(entries(110));
  const third = window.update(entries(120));
  release();
  await Promise.all([first, second, third]);
  expect(keys().at(-1)).toBe('119');
});

test('the latest jump wins when a previous jump is still rendering', async () => {
  const { window, pause, keys } = fixture();
  await window.update(entries(1000));
  const release = pause();
  const first = window.jumpTo('0');
  const second = window.jumpTo('500');
  release();
  expect(await first).toBe(false);
  expect(await second).toBe(true);
  expect(keys()).toContain('500');
});

test('user input cancels a jump waiting for its rows', async () => {
  const { window, pause, viewport } = fixture();
  await window.update(entries(1000));
  const before = window.state;
  const release = pause();
  const jump = window.jumpTo('0');
  viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -20 }));
  release();
  expect(await jump).toBe(false);
  expect(window.state.scrolling).toBe(true);
  expect(window.state.firstVisible).toBe(before.firstVisible);
  expect(window.state.lastVisible).toBe(before.lastVisible);
});

test('an aborted navigation does not commit a jump after rendering', async () => {
  const { window, pause } = fixture();
  await window.update(entries(1000));
  const before = window.state;
  const navigation = new AbortController();
  const release = pause();
  const jump = window.jumpTo('0', 'center', false, navigation.signal);
  navigation.abort();
  release();
  expect(await jump).toBe(false);
  expect(window.state.firstVisible).toBe(before.firstVisible);
  expect(window.state.lastVisible).toBe(before.lastVisible);
});

test('retains focused content across incoming updates', async () => {
  const { window, content } = fixture();
  await window.update(entries(100));
  const focused = content.firstElementChild as HTMLElement;
  focused.focus();
  await window.update(entries(200));
  expect(document.activeElement).toBe(focused);
  expect(content.contains(focused)).toBe(true);
});

test('a touch drag cancelling a delayed jump preserves movement and leaves follow mode', async () => {
  const { window, pause, viewport } = fixture();
  await window.update(entries(1000));
  const release = pause();
  const jump = window.jumpTo('0');
  viewport.dispatchEvent(new Event('touchstart'));
  viewport.scrollTop -= 100;
  viewport.dispatchEvent(new Event('scroll'));
  release();
  expect(await jump).toBe(false);
  expect(window.state.firstVisible).toBe(992);
  expect(window.state.pinned).toBe(false);
});

test('scrolls to latest through resized newer rows without exhausting an estimated tail', async () => {
  const { window, viewport, resize } = fixture();
  await window.update(entries(1000));
  await window.jumpTo('0');
  viewport.dispatchEvent(new Event('touchstart'));
  resize(100);
  for (let step = 0; step < 1100; step++) {
    const maximum = viewport.scrollHeight - viewport.clientHeight;
    viewport.scrollTop = Math.min(maximum, viewport.scrollTop + 100);
    viewport.dispatchEvent(new Event('scroll'));
    await vi.advanceTimersByTimeAsync(0);
  }
  const before = window.state.firstVisible;
  expect(window.state.lastVisible).toBe(999);
  const release = new Event('touchend');
  Object.defineProperty(release, 'touches', { value: [] });
  viewport.dispatchEvent(release);
  await vi.advanceTimersByTimeAsync(160);
  expect(window.state.firstVisible).toBe(before);
  expect(viewport.scrollTop).toBe(viewport.scrollHeight - viewport.clientHeight);
});

test('destroy prevents queued renders from publishing or writing offsets', async () => {
  const { window, pause, onChange, viewport } = fixture();
  const release = pause();
  const update = window.update(entries(100));
  window.destroy();
  release();
  await update;
  expect(onChange).not.toHaveBeenCalled();
  expect(viewport.scrollTop).toBe(0);
  expect(await window.jumpTo(null)).toBe(false);
});

const gapCases: {
  name: string;
  count: number;
  change: (f: Fixture) => void | Promise<void>;
}[] = [
  {
    name: 'rows shrink',
    count: 1_000,
    change: (f) => {
      f.resize(25);
    },
  },
  {
    name: 'rows grow',
    count: 1_000,
    change: (f) => {
      f.resize(90);
    },
  },
  {
    name: 'the viewport shrinks',
    count: 1_000,
    change: (f) => {
      f.resizeViewport(200);
    },
  },
  {
    name: 'the viewport grows',
    count: 1_000,
    change: (f) => {
      f.resizeViewport(600);
    },
  },
  {
    name: 'a short room shrinks its rows',
    count: 4,
    change: (f) => {
      f.resize(25);
    },
  },
  {
    name: 'a short room grows past the viewport',
    count: 4,
    change: (f) => {
      f.resize(90);
    },
  },
  { name: 'a message is appended', count: 1_000, change: (f) => f.window.update(entries(1_001)) },
];

test.each(gapCases)(
  'an idle pinned timeline leaves no gap under the latest row when $name',
  async ({ count, change }) => {
    const f = fixture();
    await f.window.update(entries(count));
    expect(f.window.state.pinned).toBe(true);

    await change(f);
    await vi.advanceTimersByTimeAsync(200);

    expect(f.window.state.pinned).toBe(true);
    expect(f.viewport.scrollHeight - f.viewport.clientHeight - f.viewport.scrollTop).toBe(0);
    expect(f.content.lastElementChild?.getBoundingClientRect().bottom).toBe(
      f.viewport.getBoundingClientRect().bottom
    );
  }
);

test('a send that resizes the composer before its scroll event keeps following latest', async () => {
  const f = fixture();
  await f.window.update(entries(1_000));
  expect(f.window.state.pinned).toBe(true);

  f.resizeViewport(360, false);
  f.resizeViewport(320, false);
  f.viewport.dispatchEvent(new Event('scroll'));

  expect(f.window.state.pinned).toBe(true);

  await f.window.update(entries(1_001));
  await vi.advanceTimersByTimeAsync(200);

  expect(f.window.state.pinned).toBe(true);
  expect(f.content.lastElementChild?.getBoundingClientRect().bottom).toBe(
    f.viewport.getBoundingClientRect().bottom
  );
});

test('opening on an unread marker in a room that fits leaves no gap under the last row', async () => {
  const f = fixture();
  await f.window.update(entries(4));

  await f.window.jumpTo('1', 'start');

  expect(f.content.lastElementChild?.getBoundingClientRect().bottom).toBe(
    f.viewport.getBoundingClientRect().bottom
  );
});

test('a room opened on its last unread stays flush when the marker row is removed', async () => {
  const f = fixture();
  await f.window.update(entries(1_000));
  await f.window.jumpTo('998', 'start');
  await vi.advanceTimersByTimeAsync(200);
  expect(f.window.state.pinned).toBe(true);

  await f.window.update(entries(1_000).filter((entry) => entry.key !== '998'));
  await vi.advanceTimersByTimeAsync(200);

  expect(f.content.lastElementChild?.getBoundingClientRect().bottom).toBe(
    f.viewport.getBoundingClientRect().bottom
  );
});

test('a pinned gesture stays flush when shrinking the canvas clamps its scroll offset', async () => {
  const f = fixture();
  await f.window.update(entries(10));
  const offset = f.viewport.scrollTop;
  expect(offset).toBeGreaterThan(0);
  Object.defineProperty(f.viewport, 'scrollTop', {
    configurable: true,
    get: () => Math.min(offset, f.viewport.scrollHeight - f.viewport.clientHeight),
    set: () => {},
  });
  f.viewport.dispatchEvent(new Event('touchstart'));
  f.resize(20);
  expect(f.viewport.scrollTop).toBe(0);
  expect(f.content.lastElementChild?.getBoundingClientRect().bottom).toBe(f.viewport.clientHeight);
});

test('repeated content height reads in one task measure the DOM once', async () => {
  const { window, content } = fixture();
  await window.update(entries(100));

  const measure = vi.spyOn(content, 'getBoundingClientRect');
  const first = window.contentHeight;
  expect(window.contentHeight).toBe(first);
  expect(window.contentHeight).toBe(first);
  expect(measure).toHaveBeenCalledTimes(1);

  await Promise.resolve();
  expect(window.contentHeight).toBe(first);
  expect(measure).toHaveBeenCalledTimes(2);
});

test('scrolling measures each rendered row once', async () => {
  const { window, viewport, content, render, onChange } = fixture();
  await window.update(entries(200));
  viewport.scrollTop -= 50;
  viewport.dispatchEvent(new Event('scroll'));
  await vi.advanceTimersByTimeAsync(0);
  const bounds = vi.spyOn(viewport, 'getBoundingClientRect');
  const rows = Array.from(content.children).map((row) => vi.spyOn(row, 'getBoundingClientRect'));
  render.mockClear();

  viewport.scrollTop -= 50;
  viewport.dispatchEvent(new Event('scroll'));

  expect(onChange.mock.lastCall?.[0].pinned).toBe(false);
  expect(render).not.toHaveBeenCalled();
  expect(bounds).toHaveBeenCalledTimes(1);
  for (const row of rows) expect(row).toHaveBeenCalledTimes(1);
});

test.each(['latest', 'reader', 'gesture'])(
  'resizing rows avoids intermediate positions while preserving %s',
  async (mode) => {
    const { window, viewport, content, resize } = fixture();
    await window.update(entries(200));
    if (mode !== 'latest') await window.jumpTo('80', 'start');
    if (mode === 'gesture') viewport.dispatchEvent(new Event('touchstart'));
    const anchor = content.querySelector('[data-timeline-key="80"]');
    const top = anchor?.getBoundingClientRect().top;
    const writes = vi.spyOn(content.style, 'setProperty');

    for (const height of [65.25, 50.125, 65.25]) {
      await Promise.resolve();
      writes.mockClear();
      resize(height);

      expect(writes.mock.calls.filter(([name]) => name === 'bottom').length).toBeLessThanOrEqual(2);
      if (mode === 'latest') {
        expect(content.lastElementChild?.getBoundingClientRect().bottom).toBeCloseTo(
          viewport.clientHeight,
          5
        );
        expect(window.state.pinned).toBe(true);
      } else {
        expect(anchor?.getBoundingClientRect().top).toBeCloseTo(top ?? 0, 5);
        expect(window.state.pinned).toBe(false);
      }
    }
  }
);

test('repeated wheel input without movement skips row measurements', async () => {
  const { window, viewport, content, onChange } = fixture();
  await window.update(entries(200));
  viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -20 }));
  const bounds = vi.spyOn(viewport, 'getBoundingClientRect');
  const rows = Array.from(content.children).map((row) => vi.spyOn(row, 'getBoundingClientRect'));
  onChange.mockClear();

  viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -20 }));

  expect(onChange).not.toHaveBeenCalled();
  expect(bounds).not.toHaveBeenCalled();
  for (const row of rows) expect(row).not.toHaveBeenCalled();
});

test('scrolling while a render is in flight still asks for history', async () => {
  const { window, viewport, onScroll, pause } = fixture();
  await window.update(entries(200));
  viewport.scrollTop = 5000;
  viewport.dispatchEvent(new Event('scroll'));
  await vi.advanceTimersByTimeAsync(200);
  onScroll.mockClear();

  const resume = pause();
  void window.update(entries(201));
  await Promise.resolve();
  for (const offset of [4800, 4600, 4400]) {
    viewport.scrollTop = offset;
    viewport.dispatchEvent(new Event('scroll'));
  }
  resume();
  await vi.advanceTimersByTimeAsync(0);

  expect(onScroll).toHaveBeenCalled();
});

test('a smooth jump away from the end leaves follow mode', async () => {
  const { window, viewport } = fixture();
  await window.update(entries(60));
  expect(window.state.pinned).toBe(true);
  viewport.scrollTo = () => {};

  await window.jumpTo('10', 'center', true);

  expect(window.state.pinned).toBe(false);
});

test('a clustered photo dump does not shrink the scrollable extent', async () => {
  const heightFor = (value: number) => (value < 300 ? 120 + ((value * 37) % 480) : 50);
  const { window, viewport } = fixture(heightFor, (value) => (value < 300 ? 360 : undefined));
  const count = 600;
  await window.update(entries(count));

  let trueTotal = 0;
  for (let value = 0; value < count; value += 1) trueTotal += heightFor(value);

  const error = Math.abs(viewport.scrollHeight - trueTotal) / trueTotal;
  expect(error).toBeLessThan(0.15);
});

test('the fully visible boundary excludes a partially visible last row', async () => {
  const { window, viewport } = fixture();
  await window.update(entries(60));
  await window.jumpTo('20', 'start');
  expect(window.state.firstVisible).toBe(20);
  expect(window.state.lastFullyVisible).toBe(25);

  viewport.scrollTop += 25;
  viewport.dispatchEvent(new Event('scroll'));
  expect(window.state.lastVisible).toBe(26);
  expect(window.state.lastFullyVisible).toBe(25);
});

test('a reader scrolled up reports a view that a new window resumes at the same offset', async () => {
  const first = fixture();
  await first.window.update(entries(100));
  await first.window.jumpTo('20', 'start');
  first.viewport.scrollTop -= 17;
  first.viewport.dispatchEvent(new Event('scroll'));
  await vi.advanceTimersByTimeAsync(200);
  const view = first.window.view;
  if (!view) throw new Error('a scrolled-up reader has a view');
  const row = first.content.querySelector(`[data-timeline-key="${view.key}"]`);
  if (!row) throw new Error('missing anchored row');
  const offset = row.getBoundingClientRect().top - first.viewport.getBoundingClientRect().top;
  expect(offset).toBe(view.top);

  const second = fixture();
  await second.window.update(entries(100));
  expect(await second.window.resume(view)).toBe(true);
  const resumed = second.content.querySelector(`[data-timeline-key="${view.key}"]`);
  if (!resumed) throw new Error('missing resumed row');
  expect(resumed.getBoundingClientRect().top - second.viewport.getBoundingClientRect().top).toBe(
    view.top
  );
  expect(second.window.state.pinned).toBe(false);
});

test('a reader at the latest message has no view to remember', async () => {
  const { window } = fixture();
  await window.update(entries(100));
  expect(window.state.pinned).toBe(true);
  expect(window.view).toBeNull();
});

test('a remembered view is replaced by a newer one and dropped when cleared', () => {
  rememberTimelineView('!a:x:', { key: '1', top: 3 });
  rememberTimelineView('!a:x:', { key: '2', top: 5 });
  expect(recallTimelineView('!a:x:')).toEqual({ key: '2', top: 5 });
  rememberTimelineView('!a:x:', null);
  expect(recallTimelineView('!a:x:')).toBeUndefined();
});

test('resuming at a row the window no longer holds leaves the reader where they are', async () => {
  const { window } = fixture();
  await window.update(entries(10));
  expect(await window.resume({ key: 'gone', top: 0 })).toBe(false);
});
