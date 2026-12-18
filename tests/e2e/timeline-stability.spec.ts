import { expect, test, SIGNED_OUT } from './fixtures/test';
import { historyItems, readMarkerItem, timelineItem } from './fixtures/timeline-items';
import {
  instrumentSelfWrites,
  startArrivalSample,
  startGestureSample,
} from './fixtures/timeline-probe';
import type { FakeCoreDriver } from './pages/FakeCoreDriver';
import type { RoomTimeline } from './pages/RoomTimeline';
import { nextFrames } from './fixtures/settle';

test.use({ storageState: SIGNED_OUT });

const NATIVE_FLING_REASON = 'native fling gestures need a compositor a headless run does not have';
function noNativeFling(): boolean {
  return test.info().project.use.headless ?? true;
}

const NO_WHEEL_REASON = 'mobile WebKit dispatches no wheel events';

for (const { fits, touching } of [
  { fits: false, touching: false },
  { fits: true, touching: false },
  { fits: false, touching: true },
  { fits: true, touching: true },
]) {
  test(`viewport expansion hides the bottom button without a gap (${fits ? 'all content fits' : 'overflowing content'}, ${touching ? 'touch held' : 'no touch'})`, async ({
    page,
    app,
    timeline,
    core,
    installRoomCore,
  }) => {
    await installRoomCore('ready');
    await app.openRoom('!room:example.test');
    await loadScrollableHistory(core, timeline);
    const size = page.viewportSize();
    if (!size) throw new Error('missing viewport size');
    const dimensions = await timeline.viewport.evaluate((node) => ({
      height: node.clientHeight,
      content: node.scrollHeight,
    }));
    await timeline.scrollAboveBottomAndNotify(dimensions.height + 1);
    await timeline.waitForScrollSettled();
    await expect(timeline.jumpToLatest).toBeVisible();
    if (touching) {
      await timeline.viewport.dispatchEvent('touchstart', {
        touches: [{ identifier: 1, clientX: 100, clientY: 100 }],
      });
      await timeline.viewport.evaluate(instrumentSelfWrites);
    }
    await page.setViewportSize({
      width: size.width,
      height: Math.ceil(size.height + (fits ? dimensions.content : dimensions.height * 2)),
    });
    await expect.poll(() => timeline.distanceFromBottom()).toBeLessThanOrEqual(1);
    await expect(timeline.jumpToLatest).toBeHidden();
    const gap = await timeline.viewport.evaluate((viewport) => {
      const content = viewport.querySelector('.window-rows');
      if (!content) throw new Error('missing timeline content');
      return viewport.getBoundingClientRect().bottom - content.getBoundingClientRect().bottom;
    });
    expect(Math.abs(gap)).toBeLessThanOrEqual(1);
    if (touching) {
      expect(await page.evaluate(() => window.__e2eSelfWriteCount)).toBe(0);
      await timeline.viewport.dispatchEvent('touchend', { touches: [] });
      await timeline.waitForScrollSettled();
    }
    await page.setViewportSize(size);
    await expect.poll(() => timeline.distanceFromBottom()).toBeLessThanOrEqual(1);
    await expect(timeline.jumpToLatest).toBeHidden();
  });
}

test('touch keyboard resize keeps following latest during a partial scroll adjustment', async ({
  app,
  timeline,
  core,
  installRoomCore,
}) => {
  await installRoomCore('ready');
  await app.openRoom('!room:example.test');
  await loadScrollableHistory(core, timeline);
  await timeline.waitForScrollSettled();
  await expect(timeline.jumpToLatest).toBeHidden();
  await app.composer.focus();
  await timeline.viewport.evaluate((node) => {
    node.style.maxHeight = '50%';
    const remaining = node.scrollHeight - node.clientHeight - node.scrollTop;
    if (remaining <= 0) throw new Error('timeline viewport did not shrink');
    node.scrollTop += remaining / 2;
    node.dispatchEvent(new Event('scroll'));
  });
  await expect(timeline.jumpToLatest).toBeHidden();
  await timeline.waitForScrollSettled();
  await expect.poll(() => timeline.distanceFromBottom()).toBeLessThanOrEqual(1);
  await expect(timeline.jumpToLatest).toBeHidden();
});

for (const reading of [false, true]) {
  test(`touch repeated keyboard resizing preserves ${reading ? 'the reader' : 'latest'} with incoming messages and late measurements`, async ({
    page,
    app,
    timeline,
    core,
    installRoomCore,
  }) => {
    await installRoomCore('ready');
    await app.openRoom('!room:example.test');
    await loadScrollableHistory(core, timeline);
    if (reading) {
      const height = await timeline.viewport.evaluate((node) => node.clientHeight);
      await timeline.scrollAboveBottomAndNotify(height * 2);
    }
    await timeline.waitForScrollSettled();
    const anchor = reading ? await timeline.fullyVisibleAnchor() : null;
    const viewportTop = async () => (await timeline.viewport.boundingBox())?.y ?? 0;
    const initialTop = await viewportTop();
    const size = page.viewportSize();
    if (!size) throw new Error('missing viewport size');
    const subscription = await core.subscription();
    await app.composer.focus();
    for (const [index, ratio] of [0.65, 0.5, 1].entries()) {
      await page.setViewportSize({ width: size.width, height: Math.round(size.height * ratio) });
      await core.emitTimelineDiff(subscription, [
        {
          op: 'push_back',
          value: timelineItem(`keyboard-cycle-${index}`, 'Incoming during keyboard resize'),
        },
      ]);
      const growth = await timeline.viewport.evaluate((node) => {
        const row = node.querySelector<HTMLElement>('.item');
        if (!row) throw new Error('missing row to resize');
        const before = row.getBoundingClientRect().height;
        row.style.paddingBottom = `calc(${getComputedStyle(row).paddingBottom} + 4rem)`;
        return row.getBoundingClientRect().height - before;
      });
      expect(growth).toBeGreaterThan(0);
      await timeline.waitForScrollSettled();
      if (anchor) {
        // A short touch viewport switches to the phone layout, which moves the timeline itself.
        const shift = (await viewportTop()) - initialTop;
        await timeline.expectAnchorHeld({ ...anchor, y: anchor.y + shift }, { tolerance: 2 });
        await expect(timeline.jumpToLatest).toBeVisible();
      } else {
        await expect.poll(() => timeline.distanceFromBottom()).toBeLessThanOrEqual(1);
        await expect(timeline.itemById(`keyboard-cycle-${index}`)).toBeInViewport();
        await expect(timeline.jumpToLatest).toBeHidden();
      }
    }
  });
}

test('touch timeline shrinking to fit hides the bottom button without leaving a gap', async ({
  app,
  timeline,
  core,
  installRoomCore,
}) => {
  await installRoomCore('ready');
  await app.openRoom('!room:example.test');
  await loadScrollableHistory(core, timeline);
  await timeline.scrollToAndNotify(0);
  await timeline.waitForScrollSettled();
  await expect(timeline.jumpToLatest).toBeVisible();
  await core.emitTimelineDiff(await core.subscription(), [
    {
      op: 'reset',
      values: historyItems({
        idPrefix: 'mobile',
        label: 'Mobile history',
        count: 2,
        timestampBase: 1_699_999_000_000,
      }),
    },
  ]);
  await expect(timeline.itemById('mobile-1')).toBeInViewport();
  await expect(timeline.jumpToLatest).toBeHidden();
  await expect.poll(() => timeline.distanceFromBottom()).toBeLessThanOrEqual(1);
  await expect
    .poll(() =>
      timeline.viewport.evaluate((node) => {
        const rows = node.querySelector('.window-rows');
        if (!rows) throw new Error('missing timeline rows');
        return Math.abs(rows.getBoundingClientRect().bottom - node.getBoundingClientRect().bottom);
      })
    )
    .toBeLessThanOrEqual(1);
});

test('touch navigation to a distant latest message never renders a blank frame', async ({
  page,
  app,
  timeline,
  core,
  installRoomCore,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await installRoomCore('ready');
  await app.openRoom('!room:example.test');
  await core.emitTimelineDiff(await core.subscription(), [
    {
      op: 'reset',
      values: historyItems({
        idPrefix: 'distant',
        label: 'Distant',
        count: 1000,
        timestampBase: 1_699_999_000_000,
      }),
    },
  ]);
  await expect(timeline.itemById('distant-999')).toBeInViewport();
  await timeline.scrollToAndNotify(0);
  await expect(timeline.itemById('distant-0')).toBeInViewport();
  await timeline.waitForScrollSettled();
  await expect(timeline.jumpToLatest).toBeVisible();
  const blankFrames = await timeline.jumpToLatest.evaluate(async (button) => {
    const viewport = document.querySelector('.timeline-viewport .viewport');
    if (!viewport) throw new Error('missing timeline viewport');
    (button as HTMLElement).click();
    let blank = 0;
    for (let frame = 0; frame < 60; frame++) {
      await new Promise(requestAnimationFrame);
      const bounds = viewport.getBoundingClientRect();
      if (
        !Array.from(viewport.querySelectorAll('.item')).some((row) => {
          const rect = row.getBoundingClientRect();
          return rect.bottom > bounds.top && rect.top < bounds.bottom;
        })
      )
        blank++;
    }
    return blank;
  });
  expect(blankFrames).toBe(0);
  await expect(timeline.itemById('distant-999')).toBeInViewport();
});

test('continuous touch reaches taller older history without a false boundary', async ({
  page,
  app,
  timeline,
  core,
  installRoomCore,
}) => {
  await installRoomCore('ready');
  await app.openRoom('!room:example.test');
  await page.addStyleTag({ content: '.item[data-item-id^="tall-"] { min-height: 400px; }' });
  const values = historyItems({
    idPrefix: 'short',
    label: 'History',
    count: 1000,
    timestampBase: 1_699_999_000_000,
  });
  for (let index = 0; index < 900; index++) values[index].id = `tall-${index}`;
  await core.emitTimelineDiff(await core.subscription(), [{ op: 'reset', values }]);
  await expect(timeline.itemById('short-999')).toBeInViewport();
  await timeline.waitForScrollSettled();
  await timeline.viewport.dispatchEvent('touchstart', {
    touches: [{ identifier: 1, clientX: 100, clientY: 100 }],
  });
  const result = await timeline.viewport.evaluate(async (viewport) => {
    const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
    if (!descriptor?.set) throw new Error('missing native scrollTop setter');
    let blank = false;
    let drift = 0;
    let maxRows = 0;
    let reachedStart = false;
    for (let frame = 0; frame < 500; frame++) {
      const bounds = viewport.getBoundingClientRect();
      descriptor.set.call(viewport, viewport.scrollTop - 1000);
      const anchor = Array.from(viewport.querySelectorAll('.item')).find((row) => {
        const rect = row.getBoundingClientRect();
        return rect.bottom > bounds.top && rect.top < bounds.bottom;
      });
      const content = anchor?.firstElementChild ?? anchor;
      const top = content?.getBoundingClientRect().top;
      viewport.dispatchEvent(new Event('scroll'));
      await new Promise(requestAnimationFrame);
      if (content && top !== undefined)
        drift = Math.max(
          drift,
          content.isConnected ? Math.abs(content.getBoundingClientRect().top - top) : Infinity
        );
      const rows = Array.from(viewport.querySelectorAll<HTMLElement>('.item'));
      maxRows = Math.max(maxRows, rows.length);
      const visible = rows.filter((row) => {
        const rect = row.getBoundingClientRect();
        return rect.bottom > bounds.top && rect.top < bounds.bottom;
      });
      blank ||= visible.length === 0;
      reachedStart = visible.some((row) => row.dataset.itemId === 'tall-0');
      if (reachedStart) break;
    }
    return { blank, drift, maxRows, reachedStart };
  });
  await timeline.viewport.dispatchEvent('touchend', { touches: [] });
  expect(result.reachedStart).toBe(true);
  expect(result.blank).toBe(false);
  expect(result.drift).toBeLessThanOrEqual(2);
  expect(result.maxRows).toBeLessThanOrEqual(120);
});

test('an arrival the reader is watching does not bounce the timeline', async ({
  app,
  timeline,
  core,
  installRoomCore,
}) => {
  await installRoomCore('ready');
  await app.openRoom('!room:example.test');
  await loadScrollableHistory(core, timeline);
  const subscription = await core.subscription();
  await expect.poll(() => core.commands()).toContain('timeline.mark_read');
  const sample = await startArrivalSample(timeline.viewport);
  for (let index = 0; index < 3; index += 1) {
    await core.emitTimelineDiff(subscription, [
      { op: 'push_back', value: readMarkerItem(`watched-marker-${index}`) },
      { op: 'push_back', value: timelineItem(`watched-${index}`, `Watched arrival ${index}`) },
    ]);
    await expect(timeline.itemById(`watched-${index}`)).toBeAttached();
  }
  const { overshoot, travelled } = await sample.finish();
  expect(travelled).toBeLessThan(0);
  expect(overshoot).toBeLessThanOrEqual(1);
  await expect(timeline.container.locator('.unread')).toHaveCount(0);
  await expect(timeline.itemById('watched-2')).toBeInViewport();
});

function sampleUntilAtBottom(timeline: RoomTimeline): Promise<number[]> {
  return timeline.viewport.evaluate(async (node) => {
    const distances: number[] = [];
    const deadline = performance.now() + 5_000;
    do {
      await new Promise(requestAnimationFrame);
      distances.push(node.scrollHeight - node.clientHeight - node.scrollTop);
    } while (
      node.scrollHeight - node.clientHeight - node.scrollTop > 1 &&
      performance.now() < deadline
    );
    return distances;
  });
}

async function loadScrollableHistory(core: FakeCoreDriver, timeline: RoomTimeline): Promise<void> {
  await core.emitTimelineDiff(await core.subscription(), [
    {
      op: 'reset',
      values: historyItems({
        idPrefix: 'mobile',
        label: 'Mobile history',
        count: 80,
        timestampBase: 1_699_999_000_000,
      }),
    },
  ]);
  await expect.poll(() => timeline.scrollableHeight()).toBeGreaterThan(500);
  await timeline.scrollToBottomAndNotify();
  await expect.poll(() => timeline.distanceFromBottom()).toBe(0);
  await timeline.waitForScrollSettled();
}

const PROBE_HTML =
  '<div id="probe" style="height:300px;overflow:auto;position:relative"><div style="height:2000px"><div class="item" data-event-id="probe" style="position:absolute;top:600px">Reader</div></div></div>';

test('anchor identity and position come from the same rendered row', async ({ page, timeline }) => {
  await page.setContent(
    '<div class="timeline-viewport"><div class="viewport"><div class="item" data-item-id="first" style="position:absolute;top:2rem">First</div><div class="item" data-item-id="reader" style="position:absolute;top:6rem">Reader</div></div></div>'
  );
  const positions = await timeline.items.evaluateAll((nodes) =>
    Object.fromEntries<number>(
      nodes.map(
        (node) =>
          [node.getAttribute('data-item-id') ?? '', node.getBoundingClientRect().top] as const
      )
    )
  );
  await timeline.viewport.evaluate((viewport) => {
    let frames = 120;
    const reorder = () => {
      const first = viewport.firstElementChild;
      if (first) viewport.append(first);
      if (--frames > 0) requestAnimationFrame(reorder);
    };
    requestAnimationFrame(reorder);
  });
  for (let sample = 0; sample < 100; sample++) {
    const anchor = await timeline.anchorAt(1);
    expect(anchor.y, anchor.itemId).toBe(positions[anchor.itemId]);
  }
});

test('the anchor sampler reports a row that disappears', async ({ page, timeline }) => {
  await page.setContent(
    '<div class="timeline-viewport"><div class="viewport"><div class="item" data-item-id="probe">Reader</div></div></div>'
  );
  const positions = await timeline.sampleAnchorWhile('probe', 120, async () => {
    await timeline.itemById('probe').evaluate((node) => {
      node.remove();
    });
  });
  expect(positions).toContain(Number.POSITIVE_INFINITY);
});

test('latest stays at the bottom on every frame as message heights settle', async ({
  page,
  app,
  timeline,
  installRoomCore,
}) => {
  await installRoomCore('ready');
  await page.setViewportSize({ width: 900, height: 420 });
  await app.openRoom('!room:example.test');
  await expect.poll(() => timeline.distanceFromBottom()).toBe(0);
  const gaps = await timeline.viewport.evaluate(async (viewport) => {
    const gaps: number[] = [];
    const last = viewport.querySelector<HTMLElement>('.item:last-child');
    if (!last) throw new Error('no latest row');
    last.style.paddingBottom = '120px';
    await new Promise(requestAnimationFrame);
    for (let frame = 0; frame < 12; frame += 1) {
      await new Promise(requestAnimationFrame);
      gaps.push(viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop);
    }
    return gaps;
  });
  expect(Math.max(...gaps)).toBeLessThanOrEqual(1);
});

test('a bounded timeline window reaches old messages without losing the reader', async ({
  page,
  app,
  timeline,
  core,
  installRoomCore,
}) => {
  await installRoomCore('ready');
  await page.setViewportSize({ width: 900, height: 600 });
  await app.openRoom('!room:example.test');
  const values = historyItems({
    idPrefix: 'window',
    label: 'Window',
    count: 1_000,
    timestampBase: 1_699_999_000_000,
  });
  await core.emitTimelineDiff(await core.subscription(), [{ op: 'reset', values }]);
  await expect(timeline.itemById('window-999')).toBeInViewport();
  for (let page = 0; page < 30; page += 1) {
    const first = Number(await timeline.items.first().getAttribute('data-index'));
    if (first === 0) break;
    await timeline.scrollToAndNotify(0);
    const anchor = await timeline.fullyVisibleAnchor();
    await expect
      .poll(async () => Number(await timeline.items.first().getAttribute('data-index')))
      .toBeLessThan(first);
    await timeline.expectAnchorHeld(anchor, { tolerance: 2 });
    expect(await timeline.items.count()).toBeLessThanOrEqual(120);
  }
  await expect(timeline.items.first()).toHaveAttribute('data-index', '0');
  await timeline.scrollToAndNotify(0);
  await expect(timeline.itemById('window-0')).toBeInViewport();
  await timeline.jumpToLatest.click();
  await expect(timeline.itemById('window-999')).toBeInViewport();
  await expect.poll(() => timeline.distanceFromBottom()).toBe(0);
  expect(await timeline.items.count()).toBeLessThanOrEqual(120);
});

test('continuous touch scrolling crosses window boundaries without offset writes', async ({
  page,
  app,
  timeline,
  core,
  installRoomCore,
}) => {
  await installRoomCore('ready');
  await page.setViewportSize({ width: 900, height: 600 });
  await app.openRoom('!room:example.test');
  await timeline.expectRevealed();
  await core.emitTimelineDiff(await core.subscription(), [
    {
      op: 'reset',
      values: historyItems({
        idPrefix: 'continuous',
        label: 'Continuous',
        count: 1000,
        timestampBase: 1_699_999_000_000,
      }),
    },
  ]);
  await expect(timeline.itemById('continuous-999')).toBeInViewport();
  await timeline.waitForScrollSettled();
  await timeline.viewport.dispatchEvent('touchstart', {
    touches: [{ identifier: 1, clientX: 100, clientY: 100 }],
  });
  const result = await timeline.viewport.evaluate(async (viewport) => {
    const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
    if (!descriptor?.get || !descriptor.set) throw new Error('missing scrollTop descriptor');
    const read = descriptor.get.bind(viewport);
    const write = descriptor.set.bind(viewport);
    let writes = 0;
    Object.defineProperty(viewport, 'scrollTop', {
      configurable: true,
      get: () => Number(read.call(viewport)),
      set: (value: number) => {
        writes++;
        write.call(viewport, value);
      },
    });
    const first = Number(viewport.querySelector<HTMLElement>('.item')?.dataset.index);
    let clamped = false;
    let blank = false;
    let drift = 0;
    let maxRows = 0;
    const step = async (delta: number): Promise<void> => {
      const bounds = viewport.getBoundingClientRect();
      const anchor = Array.from(viewport.querySelectorAll('.item')).find((row) => {
        const rect = row.getBoundingClientRect();
        return rect.top >= bounds.top && rect.bottom <= bounds.bottom;
      });
      const content = anchor?.firstElementChild ?? anchor;
      const top = content?.getBoundingClientRect().top;
      const previous = viewport.scrollTop;
      write.call(viewport, previous + delta);
      viewport.dispatchEvent(new Event('scroll'));
      await new Promise(requestAnimationFrame);
      if (content && top !== undefined) {
        drift = Math.max(
          drift,
          content.isConnected
            ? Math.abs(content.getBoundingClientRect().top - top + delta)
            : Number.POSITIVE_INFINITY
        );
      }
      maxRows = Math.max(maxRows, viewport.querySelectorAll('.item').length);
      blank ||= !Array.from(viewport.querySelectorAll('.item')).some((row) => {
        const rect = row.getBoundingClientRect();
        return rect.bottom > bounds.top && rect.top < bounds.bottom;
      });
      clamped ||= Math.abs(viewport.scrollTop - previous - delta) > 1;
    };
    for (let frame = 0; frame < 160; frame++) await step(-120);
    const last = Number(viewport.querySelector<HTMLElement>('.item')?.dataset.index);
    for (let frame = 0; frame < 160; frame++) await step(120);
    return { first, last, writes, clamped, blank, drift, maxRows };
  });
  await timeline.viewport.dispatchEvent('touchend', { touches: [] });
  expect(result.clamped).toBe(false);
  expect(result.blank).toBe(false);
  expect(result.writes).toBe(0);
  expect(result.drift).toBeLessThanOrEqual(2);
  expect(result.maxRows).toBeLessThanOrEqual(120);
  expect(result.last).toBeLessThan(result.first - 80);
});

test('touch scrolling reaches latest after a distant jump and taller messages', async ({
  app,
  timeline,
  core,
  installRoomCore,
}) => {
  await installRoomCore('ready');
  await app.openRoom('!room:example.test');
  await core.emitTimelineDiff(await core.subscription(), [
    {
      op: 'reset',
      values: historyItems({
        idPrefix: 'resized',
        label: 'Resized',
        count: 1000,
        timestampBase: 1_699_999_000_000,
      }),
    },
  ]);
  await expect(timeline.itemById('resized-999')).toBeInViewport();
  await timeline.scrollToAndNotify(0);
  await expect(timeline.itemById('resized-0')).toBeInViewport();
  await timeline.waitForScrollSettled();
  await timeline.viewport.evaluate(instrumentSelfWrites);
  await timeline.viewport.dispatchEvent('touchstart', {
    touches: [{ identifier: 1, clientX: 100, clientY: 100 }],
  });
  const result = await timeline.viewport.evaluate(async (viewport) => {
    const style = document.createElement('style');
    style.textContent = '.item { min-height: 120px; }';
    document.head.append(style);
    const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
    if (!descriptor?.set) throw new Error('missing native scrollTop setter');
    const write = descriptor.set.bind(viewport);
    let blank = false;
    let maxRows = 0;
    for (let frame = 0; frame < 400; frame++) {
      write(viewport.scrollTop + 400);
      viewport.dispatchEvent(new Event('scroll'));
      await new Promise(requestAnimationFrame);
      const bounds = viewport.getBoundingClientRect();
      const rows = Array.from(viewport.querySelectorAll('.item'));
      maxRows = Math.max(maxRows, rows.length);
      blank ||= !rows.some((row) => {
        const rect = row.getBoundingClientRect();
        return rect.bottom > bounds.top && rect.top < bounds.bottom;
      });
    }
    return { blank, maxRows, writes: window.__e2eSelfWriteCount };
  });
  await timeline.viewport.dispatchEvent('touchend', { touches: [] });
  await expect(timeline.itemById('resized-999')).toBeInViewport();
  expect(result.blank).toBe(false);
  expect(result.writes).toBe(0);
  expect(result.maxRows).toBeLessThanOrEqual(120);
});

test('mobile native momentum crosses the original rendered window', async ({
  page,
  app,
  timeline,
  core,
  installRoomCore,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Native touch input is driven through CDP');
  test.skip(noNativeFling(), NATIVE_FLING_REASON);
  await installRoomCore('ready');
  await app.openRoom('!room:example.test');
  await timeline.expectRevealed();
  await core.emitTimelineDiff(await core.subscription(), [
    {
      op: 'reset',
      values: historyItems({
        idPrefix: 'fling',
        label: 'Fling',
        count: 1000,
        timestampBase: 1_699_999_000_000,
      }),
    },
  ]);
  await expect(timeline.itemById('fling-999')).toBeInViewport();
  await timeline.waitForScrollSettled();
  const initialExtent = await timeline.viewport
    .locator('.window-rows')
    .evaluate((node) => node.getBoundingClientRect().height);
  const initialOffset = await timeline.scrollTop();
  const box = await timeline.viewport.boundingBox();
  if (!box) throw new Error('missing timeline bounds');
  await timeline.viewport.evaluate(instrumentSelfWrites);
  const client = await page.context().newCDPSession(page);
  await client.send('Input.synthesizeScrollGesture', {
    x: box.x + box.width / 2,
    y: box.y + box.height / 3,
    yDistance: initialExtent + box.height * 2,
    speed: 4000,
    preventFling: false,
    gestureSourceType: 'touch',
  });
  expect(initialOffset - (await timeline.scrollTop())).toBeGreaterThan(initialExtent);
  expect(await page.evaluate(() => window.__e2eSelfWriteCount)).toBe(0);
  await timeline.fullyVisibleAnchor();
  expect(await timeline.items.count()).toBeLessThanOrEqual(120);
  await client.detach();
});

test('late row measurements above the reader never move the visible message', async ({
  page,
  app,
  timeline,
  installRoomCore,
}) => {
  await installRoomCore('ready');
  await page.setViewportSize({ width: 900, height: 420 });
  await app.openRoom('!room:example.test');
  await timeline.scrollAboveBottomAndNotify(150);
  await timeline.waitForScrollSettled();
  const anchor = await timeline.fullyVisibleAnchor();
  const positions = await timeline.sampleAnchorWhile(anchor.itemId, 500, async () => {
    await timeline.viewport.evaluate((viewport) => {
      const top = viewport.getBoundingClientRect().top;
      const above = Array.from(viewport.querySelectorAll<HTMLElement>('.item')).filter(
        (row) => row.getBoundingClientRect().bottom < top
      );
      if (!above.length) throw new Error('no overscanned rows above reader');
      for (const row of above) row.style.paddingBottom = '120px';
    });
  });
  expect(Math.max(...positions.map((top) => Math.abs(top - anchor.y)))).toBeLessThanOrEqual(2);
});

test('large history pages never displace or unmount the visible reader', async ({
  page,
  app,
  timeline,
  core,
  installRoomCore,
}) => {
  await installRoomCore('ready');
  await page.setViewportSize({ width: 900, height: 420 });
  await app.openRoom('!room:example.test');
  await timeline.scrollToAndNotify(200);
  await timeline.waitForScrollSettled();
  const subscription = await core.subscription();
  const anchor = await timeline.fullyVisibleAnchor();
  for (let round = 0; round < 4; round += 1) {
    const values = historyItems({
      idPrefix: `page-${String(round)}`,
      label: 'History',
      count: 80,
      timestampBase: 1_699_999_000_000 - round * 1_000,
      body: (index) => `History ${String(index)} ${'wrapping content '.repeat((index % 5) * 20)}`,
    });
    const positions = await core.sampleAnchorWhile(
      anchor.itemId,
      subscription,
      values.map((value, index) => ({ op: 'insert', index: index + 1, value })),
      500
    );
    expect(Math.max(...positions.map((top) => Math.abs(top - anchor.y)))).toBeLessThanOrEqual(2);
    await timeline.expectAnchorHeld(anchor, { tolerance: 2 });
  }
});

test('reading just above latest stays fixed when typing shrinks the viewport', async ({
  page,
  app,
  timeline,
  core,
  installRoomCore,
}) => {
  await installRoomCore('ready');
  await page.setViewportSize({ width: 900, height: 420 });
  await app.openRoom('!room:example.test');
  await timeline.expectRevealed();
  await timeline.scrollAboveBottomAndNotify(
    (await timeline.viewport.evaluate((node) => node.clientHeight)) + 30
  );
  await timeline.waitForScrollSettled();
  await expect(timeline.jumpToLatest).toBeVisible();
  const anchor = await timeline.fullyVisibleAnchor();
  const positions = await timeline.sampleAnchorWhile(anchor.itemId, 400, async () => {
    await core.emitTyping('!room:example.test', ['@alice:example.test']);
  });
  expect(Math.max(...positions.map((top) => Math.abs(top - anchor.y)))).toBeLessThanOrEqual(2);
  await expect(timeline.jumpToLatest).toBeVisible();
});

test('scrolling through unmeasured history preserves the requested movement every frame', async ({
  page,
  app,
  timeline,
  core,
  installRoomCore,
}) => {
  await installRoomCore('ready');
  await page.setViewportSize({ width: 900, height: 600 });
  await app.openRoom('!room:example.test');
  await timeline.expectRevealed();
  const subscription = await core.subscription();
  const items = historyItems({
    idPrefix: 'variable',
    label: 'Variable history',
    count: 250,
    timestampBase: 1_699_999_000_000,
    body: (index) =>
      `Message ${String(index)} ${'long wrapping content '.repeat((index % 5) * 25)}`,
  });
  await core.emitTimelineDiff(subscription, [{ op: 'reset', values: items }]);
  await timeline.scrollToBottomAndNotify();
  await timeline.waitForScrollSettled();
  await expect
    .poll(async () => {
      await timeline.wheelUp(45);
      await timeline.waitForScrollSettled();
      return timeline.distanceFromBottom();
    })
    .toBeGreaterThan(0);

  const drift = await timeline.viewport.evaluate(async (viewport) => {
    const errors: number[] = [];
    for (let step = 0; step < 80; step += 1) {
      const bounds = viewport.getBoundingClientRect();
      const anchor = Array.from(viewport.querySelectorAll<HTMLElement>('.item')).find((row) => {
        const rect = row.getBoundingClientRect();
        return rect.bottom > bounds.top && rect.top < bounds.bottom;
      });
      if (!anchor) throw new Error('scrolling left the viewport blank');
      const top = anchor.getBoundingClientRect().top;
      const before = viewport.scrollTop;
      viewport.scrollTop -= 45;
      const movement = before - viewport.scrollTop;
      for (let frame = 0; frame < 3; frame += 1) {
        await new Promise(requestAnimationFrame);
        if (!anchor.isConnected) throw new Error('scrolling discarded a visible anchor');
        errors.push(Math.abs(anchor.getBoundingClientRect().top - top - movement));
      }
    }
    return Math.max(...errors);
  });

  expect(drift, 'layout corrections must preserve the reader’s scroll').toBeLessThanOrEqual(2);
});

test('real wheel input through unmeasured history moves the reader by exactly the wheel', async ({
  page,
  app,
  timeline,
  core,
  installRoomCore,
}) => {
  test.skip(!timeline.supportsWheel, NO_WHEEL_REASON);
  await installRoomCore('endless_history');
  await page.setViewportSize({ width: 900, height: 600 });
  await app.openRoom('!room:example.test');
  await timeline.expectRevealed();
  await expect.poll(() => timeline.distanceFromBottom()).toBe(0);
  await timeline.viewport.hover();

  await timeline.viewport.evaluate(instrumentSelfWrites);

  await page.evaluate(() => new Promise(requestAnimationFrame));
  const WHEEL = 120;
  const TICKS = 25;
  let worstFrame = 0;
  let worstTick = 0;
  const misses: object[] = [];
  let dropped = 0;
  for (let tick = 0; tick < TICKS; tick += 1) {
    await timeline.viewport.evaluate((node) => {
      node.dataset.wheelReceived = 'false';
      node.addEventListener(
        'wheel',
        () => {
          node.dataset.wheelReceived = 'true';
        },
        { once: true }
      );
    });
    const sampling = await startGestureSample(timeline.viewport, {
      frames: 300,
      quietFrames: 6,
    });
    await page.mouse.wheel(0, -WHEEL);
    await expect(timeline.viewport).toHaveAttribute('data-wheel-received', 'true');
    const result = await sampling.finish();
    expect(result.unexpectedScrolls, 'smooth commands must not fight the wheel').toEqual([]);
    worstFrame = Math.max(worstFrame, result.frameError);
    if (!result.moved && !result.clamped) {
      dropped += 1;
      continue;
    }
    const missed = result.clamped ? 0 : Math.abs(result.readerMovement + WHEEL);
    if (missed > 2 || result.frameError > 2) {
      misses.push({ tick, pages: await core.paginateCount(), ...result });
    }
    worstTick = Math.max(worstTick, missed);
  }
  expect(dropped, 'the input pipeline dropped too many wheel notches').toBeLessThanOrEqual(2);
  expect(misses, 'wheel notches the reader did not receive in full').toEqual([]);

  expect(worstFrame, 'a row moved on screen by more than the reader scrolled').toBeLessThanOrEqual(
    2
  );
  expect(worstTick, 'a wheel notch was not honoured in full').toBeLessThanOrEqual(2);
  expect(await core.paginateCount()).toBeGreaterThanOrEqual(2);
});

test('a second history page landing during the first hold keeps the reader fixed', async ({
  page,
  app,
  timeline,
  core,
  installRoomCore,
}) => {
  await installRoomCore('ready');
  await page.setViewportSize({ width: 900, height: 420 });
  await app.openRoom('!room:example.test');
  await timeline.scrollToAndNotify(200);
  await timeline.waitForScrollSettled();
  const subscription = await core.subscription();
  const anchor = await timeline.fullyVisibleAnchor();
  const pages = [0, 1].map((round) =>
    historyItems({
      idPrefix: `overlap-${String(round)}`,
      label: 'Overlap',
      count: 80,
      timestampBase: 1_699_998_000_000 - round * 1_000,
      body: (index) => `Overlap ${String(index)} ${'wrapping content '.repeat((index % 5) * 20)}`,
    }).map((value, index) => ({ op: 'insert', index: index + 1, value }))
  );

  const positions = await page.evaluate(
    async ({ itemId, subscription, pages }) => {
      const positions: number[] = [];
      const sample = (): void => {
        const row = document.querySelector<HTMLElement>(`[data-item-id="${itemId}"]`);
        positions.push(row ? row.getBoundingClientRect().top : Number.POSITIVE_INFINITY);
      };
      sample();
      window.__e2eEmitTimelineEvent({ type: 'timeline_diff', subscription, diffs: pages[0] });
      window.setTimeout(() => {
        window.__e2eEmitTimelineEvent({ type: 'timeline_diff', subscription, diffs: pages[1] });
      }, 50);
      const deadline = performance.now() + 700;
      while (performance.now() < deadline) {
        await new Promise(requestAnimationFrame);
        sample();
      }
      return positions;
    },
    { itemId: anchor.itemId, subscription, pages }
  );

  expect(Math.max(...positions.map((top) => Math.abs(top - anchor.y)))).toBeLessThanOrEqual(2);
  await timeline.expectAnchorHeld(anchor, { tolerance: 2 });
});

test('the reveal is final: nothing moves in the first second after the room opens', async ({
  page,
  isMobile,
  app,
  timeline,
  installRoomCore,
}) => {
  await installRoomCore('ready');
  if (!isMobile) await page.setViewportSize({ width: 900, height: 420 });
  await page.addInitScript(() => {
    window.__e2eRevealReport = new Promise((resolve, reject) => {
      const observer = new MutationObserver(() => {
        const container = document.querySelector<HTMLElement>('.timeline-viewport:not(.initial)');
        const viewport = container?.querySelector<HTMLElement>('.viewport');
        if (!container || !viewport) return;
        observer.disconnect();
        const bounds = viewport.getBoundingClientRect();
        const first = Array.from(viewport.querySelectorAll<HTMLElement>('.item')).find((row) => {
          const rect = row.getBoundingClientRect();
          return rect.bottom > bounds.top && rect.top < bounds.bottom;
        });
        if (!first) {
          reject(new Error('revealed an empty viewport'));
          return;
        }
        const content = first.querySelector('.message-main') ?? first;
        const report = { gaps: [] as number[], readerTops: [] as number[], hiddenAgain: false };
        const sample = (): void => {
          report.hiddenAgain ||= container.classList.contains('initial');
          report.gaps.push(viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop);
          report.readerTops.push(
            content.isConnected ? content.getBoundingClientRect().top : Number.POSITIVE_INFINITY
          );
        };
        sample();
        const deadline = performance.now() + 1_000;
        const frame = (): void => {
          sample();
          if (performance.now() < deadline) requestAnimationFrame(frame);
          else resolve(report);
        };
        requestAnimationFrame(frame);
      });
      observer.observe(document, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class'],
      });
    });
  });
  await app.openRoom('!room:example.test', { settled: false });
  await timeline.expectRevealed({ timeout: 30_000 });
  const report = await page.evaluate(() => window.__e2eRevealReport);
  expect(report.hiddenAgain).toBe(false);
  expect(
    Math.max(...report.gaps),
    `Bottom gaps: ${JSON.stringify(report.gaps)}`
  ).toBeLessThanOrEqual(1);
  expect(Math.max(...report.readerTops) - Math.min(...report.readerTops)).toBeLessThanOrEqual(1);
});

test.describe('touch', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('mobile native momentum control', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'touch input is driven through CDP');
    test.skip(noNativeFling(), NATIVE_FLING_REASON);
    await page.setContent(PROBE_HTML);
    const viewport = page.locator('#probe');
    const client = await page.context().newCDPSession(page);
    const box = await viewport.boundingBox();
    if (!box) throw new Error('missing viewport');
    for (let drag = 0; drag < 4; drag += 1) {
      await viewport.evaluate((node) => {
        node.scrollTop = 1000;
      });
      const x = box.x + box.width / 2;
      const y = box.y + 60;
      await client.send('Input.synthesizeScrollGesture', {
        x,
        y,
        yDistance: 96,
        speed: 1000,
        preventFling: false,
        gestureSourceType: 'touch',
      });
      await nextFrames(page, 30);
      expect(await viewport.evaluate((node) => node.scrollTop)).toBeLessThan(888);
    }
  });

  for (const momentum of [false, true]) {
    test(
      // eslint-disable-next-line playwright/valid-title -- one of two literal titles chosen by the loop's `momentum` flag
      momentum
        ? 'a mobile flick stays stable while history loads during momentum'
        : 'a finger drag through unmeasured history moves the reader by exactly the drag',
      async ({ page, app, timeline, core, installRoomCore, browserName }) => {
        test.skip(browserName !== 'chromium', 'touch input is driven through CDP');
        test.skip(momentum && noNativeFling(), NATIVE_FLING_REASON);
        await installRoomCore('endless_history');
        await app.openRoom('!room:example.test');
        await timeline.expectRevealed();
        await expect.poll(() => timeline.distanceFromBottom()).toBe(0);
        const box = await timeline.viewport.boundingBox();
        if (!box) throw new Error('viewport has no bounds');
        const x = box.x + box.width / 2;
        const startY = box.y + box.height * 0.3;
        const client = await page.context().newCDPSession(page);

        await timeline.viewport.evaluate(instrumentSelfWrites);

        const STEP = momentum ? 16 : 24;
        const STEPS = momentum ? 6 : 12;
        const DRAGS = 8;
        const misses: object[] = [];
        let worstFrame = 0;
        for (let drag = 0; drag < DRAGS; drag += 1) {
          const sampling = await startGestureSample(timeline.viewport, {
            frames: 300,
            quietFrames: 12,
          });

          if (momentum) {
            await client.send('Input.synthesizeScrollGesture', {
              x,
              y: startY,
              yDistance: STEP * STEPS,
              speed: 1000,
              preventFling: false,
              gestureSourceType: 'touch',
            });
          } else {
            await client.send('Input.dispatchTouchEvent', {
              type: 'touchStart',
              touchPoints: [{ x, y: startY }],
            });
            for (let step = 1; step <= STEPS; step += 1) {
              await client.send('Input.dispatchTouchEvent', {
                type: 'touchMove',
                touchPoints: [{ x, y: startY + step * STEP }],
              });
              await nextFrames(page, 1);
            }
            await nextFrames(page, 8);
            await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
          }

          const result = await sampling.finish();
          expect(result.unexpectedScrolls, 'smooth commands must not fight the finger').toEqual([]);
          worstFrame = Math.max(worstFrame, result.frameError);
          const missed = momentum
            ? result.readerMovement > -STEP * (STEPS + 1)
            : Math.abs(result.readerMovement + STEP * STEPS) > STEP;
          if ((!result.clamped && missed) || result.frameError > 2) {
            misses.push({ drag, pages: await core.paginateCount(), ...result });
          }
        }

        expect(misses, 'drags the reader did not receive in full').toEqual([]);
        expect(
          worstFrame,
          'a row moved on screen by more than the finger dragged'
        ).toBeLessThanOrEqual(2);
        expect(await core.paginateCount()).toBeGreaterThanOrEqual(2);
      }
    );
  }
});

test.describe('mobile', () => {
  test.beforeEach(({ isMobile }) => {
    test.skip(!isMobile, 'Requires a mobile browser profile');
  });

  test('iOS history updates never write scroll offsets during touch or momentum', async ({
    page,
    app,
    timeline,
    core,
    installRoomCore,
    browserName,
  }) => {
    test.skip(browserName !== 'webkit', 'iOS scroll-write contract');
    await installRoomCore('ready');
    await app.openRoom('!room:example.test');
    await loadScrollableHistory(core, timeline);
    await timeline.scrollAboveBottomAndNotify(200);
    await timeline.waitForScrollSettled();
    const anchor = await timeline.fullyVisibleAnchor();
    await timeline.viewport.evaluate(instrumentSelfWrites);
    const index = Number(await timeline.itemById(anchor.itemId).getAttribute('data-index'));
    await timeline.viewport.dispatchEvent('touchstart', {
      touches: [{ identifier: 1, clientX: 100, clientY: 300 }],
    });
    await core.emitTimelineDiff(await core.subscription(), [
      { op: 'push_front', value: timelineItem('ios-older', 'Older iOS history') },
    ]);
    await nextFrames(page, 15);
    expect(await page.evaluate(() => window.__e2eSelfWriteCount)).toBe(0);
    await timeline.expectAnchorHeld(anchor, { tolerance: 2 });
    const subscription = await core.subscription();
    const older = timelineItem('ios-older-again', 'More iOS history');
    const writes = await timeline.viewport.evaluate(
      async (node, { subscription, older }) => {
        const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
        if (!descriptor?.set) throw new Error('missing native scrollTop setter');
        node.dispatchEvent(Object.assign(new Event('touchend'), { touches: [] }));
        const counts: number[] = [];
        for (let frame = 0; frame < 5; frame += 1) {
          descriptor.set.call(node, node.scrollTop - 6);
          node.dispatchEvent(new Event('scroll'));
          if (frame === 2) {
            window.__e2eEmitTimelineEvent({
              type: 'timeline_diff',
              subscription,
              diffs: [{ op: 'push_front', value: older }],
            });
          }
          await new Promise((resolve) => setTimeout(resolve, 60));
          counts.push(window.__e2eSelfWriteCount);
        }
        return counts;
      },
      { subscription, older }
    );
    expect(writes).toEqual([0, 0, 0, 0, 0]);
    await expect(timeline.itemById(anchor.itemId)).toHaveAttribute('data-index', String(index + 2));
    await timeline.expectAnchorHeld({ ...anchor, y: anchor.y + 30 }, { tolerance: 2 });
  });

  test('jump to latest respects reduced motion', async ({
    page,
    app,
    timeline,
    core,
    installRoomCore,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await installRoomCore('ready');
    await app.openRoom('!room:example.test');
    await loadScrollableHistory(core, timeline);
    await timeline.scrollAboveBottomAndNotify(
      await timeline.viewport.evaluate((node) => node.clientHeight + 1)
    );
    await timeline.waitForScrollSettled();
    await expect(timeline.jumpToLatest).toBeVisible();
    const before = await timeline.distanceFromBottom();
    const sampling = sampleUntilAtBottom(timeline);
    await timeline.jumpToLatest.tap();
    const distances = await sampling;
    expect(
      distances.some((distance) => distance > 1 && distance < before - 1),
      'a reduced-motion jump should land without rendering intermediate positions'
    ).toBe(false);
    await expect.poll(() => timeline.distanceFromBottom()).toBeLessThanOrEqual(1);
    await expect(timeline.jumpToLatest).toBeHidden();
  });

  test('latest remains visible through keyboard-sized viewport changes', async ({
    page,
    app,
    timeline,
    installRoomCore,
  }) => {
    await installRoomCore('ready');
    await app.openRoom('!room:example.test');
    await expect.poll(() => timeline.distanceFromBottom()).toBe(0);
    await app.composer.focus();
    const size = page.viewportSize();
    if (!size) throw new Error('missing mobile viewport');
    await page.setViewportSize({ width: size.width, height: size.height - 300 });
    await timeline.expectAtLatest('General message 19');
    await page.setViewportSize(size);
    await timeline.expectAtLatest('General message 19');
    expect(await page.evaluate(() => document.documentElement.scrollTop)).toBe(0);
  });

  test('opening and closing the keyboard preserves a reader in history', async ({
    page,
    app,
    timeline,
    core,
    installRoomCore,
  }) => {
    await installRoomCore('ready');
    await app.openRoom('!room:example.test');
    await loadScrollableHistory(core, timeline);
    await timeline.scrollAboveBottomAndNotify(200);
    await timeline.waitForScrollSettled();
    await expect.poll(() => timeline.distanceFromBottom()).toBeGreaterThan(0);
    const anchor = await timeline.fullyVisibleAnchor();
    const size = page.viewportSize();
    if (!size) throw new Error('missing mobile viewport');
    await app.composer.focus();
    await page.setViewportSize({ width: size.width, height: size.height - 300 });
    await timeline.expectAnchorHeld(anchor, { tolerance: 2 });
    await page.setViewportSize(size);
    await timeline.expectAnchorHeld(anchor, { tolerance: 2 });
    await expect.poll(() => timeline.distanceFromBottom()).toBeGreaterThan(0);
  });

  test('rotating the viewport preserves the reader’s position within the timeline', async ({
    page,
    app,
    timeline,
    core,
    installRoomCore,
  }) => {
    await installRoomCore('ready');
    await app.openRoom('!room:example.test');
    await loadScrollableHistory(core, timeline);
    await timeline.scrollAboveBottomAndNotify(200);
    await timeline.waitForScrollSettled();
    await expect.poll(() => timeline.distanceFromBottom()).toBeGreaterThan(0);
    const anchor = await timeline.fullyVisibleAnchor();
    const before = await timeline.viewport.boundingBox();
    const size = page.viewportSize();
    if (!size || !before) throw new Error('missing mobile viewport');
    await page.setViewportSize({ width: size.height, height: size.width });
    await expect
      .poll(async () => {
        const row = await timeline.itemById(anchor.itemId).boundingBox();
        const viewport = await timeline.viewport.boundingBox();
        return row && viewport ? Math.abs(row.y - viewport.y - (anchor.y - before.y)) : Infinity;
      })
      .toBeLessThanOrEqual(2);
  });

  test('jump to latest finishes and resumes following incoming messages', async ({
    page,
    app,
    timeline,
    core,
    installRoomCore,
  }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await installRoomCore('ready');
    await app.openRoom('!room:example.test');
    await loadScrollableHistory(core, timeline);
    await timeline.scrollAboveBottomAndNotify(
      await timeline.viewport.evaluate((node) => node.clientHeight + 1)
    );
    await expect(timeline.jumpToLatest).toBeVisible();
    let measured = Number.NaN;
    await expect
      .poll(
        async () => {
          const height = await timeline.scrollableHeight();
          const same = height === measured;
          measured = height;
          return same;
        },
        { intervals: [250] }
      )
      .toBe(true);
    const before = await timeline.distanceFromBottom();
    const sampling = sampleUntilAtBottom(timeline);
    await timeline.jumpToLatest.tap();
    const distances = await sampling;
    expect(
      distances.some((distance) => distance > 1 && distance < before - 1),
      'the requested smooth jump should render intermediate positions'
    ).toBe(true);
    await expect.poll(() => timeline.distanceFromBottom()).toBe(0);
    const subscription = await core.subscription();
    await core.emitTimelineDiff(subscription, [
      { op: 'push_back', value: timelineItem('mobile-incoming', 'Mobile incoming') },
    ]);
    await timeline.expectAtLatest('Mobile incoming');
    await expect(timeline.jumpToLatest).toBeHidden();
  });
});

test('a message the reader sends from the bottom is followed on every frame', async ({
  page,
  app,
  timeline,
  core,
  installRoomCore,
  hasTouch,
}) => {
  await installRoomCore('ready');
  await page.setViewportSize({ width: 900, height: 420 });
  await app.openRoom('!room:example.test');
  await timeline.expectRevealed();
  await expect.poll(() => timeline.distanceFromBottom()).toBe(0);
  const subscription = await core.subscription();
  const sends = [
    { id: 'sent-from-bottom-short', body: 'A short message I just sent', method: 'enter' },
    {
      id: 'sent-from-bottom-tall',
      body: Array.from(
        // Taller than the viewport in every layout, so its top may sit above the fold.
        { length: 14 },
        (_, index) => `Wrapped line ${index} ${'with text '.repeat(12)}`
      ).join('\n'),
      method: 'button',
    },
    { id: 'sent-from-bottom-follow-up', body: 'A short follow-up message', method: 'enter' },
  ] as const;
  const initialComposerHeight = await app.composer.evaluate(
    (node) => node.getBoundingClientRect().height
  );
  for (const [index, send] of sends.entries()) {
    await app.composer.fill(send.body);
    if (index === 1) {
      await expect
        .poll(() => app.composer.evaluate((node) => node.getBoundingClientRect().height))
        .toBeGreaterThan(initialComposerHeight);
    }
    // Enter adds a line on touch screens, so only a keyboard-first browser sends with it.
    if (send.method === 'button' || hasTouch) await app.sendMessage.click();
    else await app.composer.press('Enter');
    await expect
      .poll(
        async () => (await core.commands()).filter((command) => command === 'messages.send').length
      )
      .toBe(index + 1);
    await expect(app.composer).toHaveText('');
    const echo = {
      ...timelineItem(send.id, send.body),
      event_id: null,
      transaction_id: `txn-${send.id}`,
      is_own: true,
      send_state: { status: 'sending' as const },
    };
    const result = await page.evaluate(
      async ({ subscription, echo }) => {
        const viewport = document.querySelector<HTMLElement>('.timeline-viewport .viewport');
        if (!viewport) throw new Error('no viewport');
        const gaps: number[] = [];
        let visible = true;
        window.__e2eEmitTimelineEvent({
          type: 'timeline_diff',
          subscription,
          diffs: [{ op: 'push_back', value: echo }],
        });
        for (let frame = 0; frame < 30; frame += 1) {
          await new Promise(requestAnimationFrame);
          gaps.push(viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop);
          const row = viewport.querySelector<HTMLElement>(`[data-item-id="${echo.id}"]`);
          if (!row) continue;
          const rowBounds = row.getBoundingClientRect();
          const viewportBounds = viewport.getBoundingClientRect();
          visible &&=
            rowBounds.bottom <= viewportBounds.bottom + 1 &&
            rowBounds.bottom >= viewportBounds.top &&
            (rowBounds.height > viewport.clientHeight || rowBounds.top >= viewportBounds.top - 1);
          if (frame === 15) {
            window.__e2eEmitTimelineEvent({
              type: 'timeline_diff',
              subscription,
              diffs: [
                {
                  op: 'set',
                  index: window.__e2eTimelineIndexOf(subscription, echo.id),
                  value: {
                    ...echo,
                    event_id: `$${echo.id}`,
                    transaction_id: null,
                    send_state: null,
                  },
                },
              ],
            });
          }
        }
        return { gaps, visible };
      },
      { subscription, echo }
    );
    expect(Math.max(...result.gaps)).toBeLessThanOrEqual(1);
    expect(result.visible).toBe(true);
    await expect(timeline.itemById(send.id)).toHaveAttribute('data-event-id', `$${send.id}`);
  }
});

test('deleting the last composer character keeps following latest', async ({
  page,
  app,
  timeline,
  core,
  installRoomCore,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 900, height: 420 });
  await page.addInitScript(() => {
    localStorage.setItem(
      'sable-preferences',
      JSON.stringify({ urlPreviews: true, encryptedUrlPreviews: true })
    );
  });
  await installRoomCore('ready');
  await app.openRoom('!room:example.test');
  const subscription = await core.subscription();
  const linkBody = 'A link preview https://example.test/article';
  await core.emitTimelineDiff(subscription, [
    {
      op: 'push_back',
      value: {
        ...timelineItem('empty-draft-link', linkBody),
        event_id: null,
        transaction_id: 'empty-draft-link-txn',
        is_own: true,
        content: {
          kind: 'message',
          body: linkBody,
          html: 'A link preview <a href="https://example.test/article">https://example.test/article</a>',
          msgtype: 'text',
          edited: false,
        },
      },
    },
  ]);
  await expect(page.locator('.link-preview')).toBeVisible();
  await expect.poll(() => timeline.distanceFromBottom()).toBeLessThanOrEqual(1);
  await expect(timeline.jumpToLatest).toBeHidden();
  await app.composer.focus();
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await app.composer.press('a');
    await expect(app.composer).toHaveText('a');
    await timeline.waitForScrollSettled();
    const sampling = timeline.viewport.evaluate(async (node) => {
      const gaps: number[] = [];
      for (let frame = 0; frame < 20; frame += 1) {
        await new Promise(requestAnimationFrame);
        gaps.push(node.scrollHeight - node.clientHeight - node.scrollTop);
      }
      return gaps;
    });
    await app.composer.press('Backspace');
    const samples = await sampling;
    expect(Math.max(...samples), JSON.stringify(samples)).toBeLessThanOrEqual(1);
    await expect(app.composer).toHaveText('');
    await expect.poll(() => timeline.distanceFromBottom()).toBeLessThanOrEqual(1);
    await expect(timeline.jumpToLatest).toBeHidden();
  }
  const body = 'Follow-up after empty draft';
  await app.composer.fill(body);
  await app.sendMessage.click();
  await expect(app.composer).toHaveText('');
  await core.emitTimelineDiff(subscription, [
    {
      op: 'push_back',
      value: {
        ...timelineItem('empty-draft-follow-up', body),
        event_id: null,
        transaction_id: 'empty-draft-follow-up-txn',
        is_own: true,
      },
    },
  ]);
  await expect(timeline.itemById('empty-draft-follow-up')).toBeInViewport();
  await expect.poll(() => timeline.distanceFromBottom()).toBeLessThanOrEqual(1);
  await expect(timeline.jumpToLatest).toBeHidden();
});

test('follows sent links after scrolling back to the bottom in Firefox', async ({
  browserName,
  page,
  app,
  timeline,
  core,
  installRoomCore,
}) => {
  test.skip(browserName !== 'firefox', 'Firefox fractional scroll regression');
  await page.setViewportSize({ width: 901, height: 421 });
  await page.addInitScript(() => {
    localStorage.setItem(
      'sable-preferences',
      JSON.stringify({ urlPreviews: true, encryptedUrlPreviews: true })
    );
  });
  await installRoomCore('ready');
  await app.openRoom('!room:example.test');
  await core.emitTimelineDiff(await core.subscription(), [
    {
      op: 'reset',
      values: historyItems({
        idPrefix: 'firefox-regression',
        label: 'Firefox regression history',
        count: 100,
        timestampBase: 1_699_999_000_000,
      }),
    },
  ]);
  await expect.poll(() => timeline.scrollableHeight()).toBeGreaterThan(500);
  await timeline.scrollToBottomAndNotify();
  await expect.poll(() => timeline.distanceFromBottom()).toBeLessThanOrEqual(1);
  await timeline.waitForScrollSettled();

  await page.evaluate(() => {
    document.documentElement.style.zoom = '87.5%';
  });
  await timeline.waitForScrollSettled();

  await timeline.viewport.hover();
  await page.mouse.wheel(0, -500);
  await timeline.waitForScrollSettled();
  await expect.poll(() => timeline.distanceFromBottom()).toBeGreaterThan(100);

  await page.mouse.wheel(0, 5000);
  await timeline.waitForScrollSettled();
  await expect.poll(() => timeline.distanceFromBottom()).toBeLessThanOrEqual(2);

  const subscription = await core.subscription();
  const body = 'Firefox regression https://example.test/article';
  await app.composer.fill(body);
  await app.composer.press('Enter');
  await core.emitTimelineDiff(subscription, [
    {
      op: 'push_back',
      value: {
        ...timelineItem('firefox-regression-link', body),
        event_id: null,
        transaction_id: 'firefox-regression-txn',
        is_own: true,
        content: {
          kind: 'message',
          body,
          html: 'Firefox regression <a href="https://example.test/article">https://example.test/article</a>',
          msgtype: 'text',
          edited: false,
        },
      },
    },
  ]);

  const preview = page.locator('.link-preview');
  await expect(preview).toBeVisible();
  await expect(preview).toBeInViewport();
  await expect.poll(() => timeline.distanceFromBottom()).toBeLessThanOrEqual(2);
});

test('an incoming message never moves a reader who is reading history', async ({
  page,
  app,
  timeline,
  core,
  installRoomCore,
}) => {
  await installRoomCore('ready');
  await page.setViewportSize({ width: 900, height: 420 });
  await app.openRoom('!room:example.test');
  await timeline.scrollToAndNotify(200);
  await timeline.waitForScrollSettled();
  const subscription = await core.subscription();
  const anchor = await timeline.fullyVisibleAnchor();
  const positions = await core.sampleAnchorWhile(
    anchor.itemId,
    subscription,
    [{ op: 'push_back', value: timelineItem('incoming-while-reading', 'Incoming while reading') }],
    400
  );
  expect(Math.max(...positions.map((top) => Math.abs(top - anchor.y)))).toBeLessThanOrEqual(1);
});

test('a message sent while reading history leaves the reader in place', async ({
  page,
  app,
  timeline,
  core,
  installRoomCore,
}) => {
  await installRoomCore('ready');
  await page.setViewportSize({ width: 900, height: 420 });
  await app.openRoom('!room:example.test');
  await timeline.scrollToAndNotify(200);
  await timeline.waitForScrollSettled();
  await expect.poll(() => timeline.distanceFromBottom()).toBeGreaterThan(0);
  const subscription = await core.subscription();
  const anchor = await timeline.fullyVisibleAnchor();
  const positions = await core.sampleAnchorWhile(
    anchor.itemId,
    subscription,
    [
      {
        op: 'push_back',
        value: {
          ...timelineItem('sent-from-history', 'A message I sent while reading'),
          event_id: null,
          transaction_id: 'txn-sent-from-history',
          is_own: true,
        },
      },
    ],
    400
  );
  expect(Math.max(...positions.map((top) => Math.abs(top - anchor.y)))).toBeLessThanOrEqual(1);
  await expect.poll(() => timeline.distanceFromBottom()).toBeGreaterThan(0);
});

test('keeps jump to latest hidden within a page of the end and shows it a page away', async ({
  page,
  app,
  timeline,
  core,
  installRoomCore,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await installRoomCore('ready');
  await app.openRoom('!room:example.test');
  await loadScrollableHistory(core, timeline);
  await timeline.scrollAboveBottomAndNotify(30);
  await timeline.waitForScrollSettled();
  await expect.poll(() => timeline.distanceFromBottom()).toBeGreaterThan(0);
  await expect(timeline.jumpToLatest).toBeHidden();

  const height = await timeline.viewport.evaluate((node) => node.clientHeight);
  await timeline.scrollAboveBottomAndNotify(height + 30);
  await timeline.waitForScrollSettled();
  await expect(timeline.jumpToLatest).toBeVisible();

  const faded = await timeline.viewport.evaluate(async (viewport) => {
    const control = document.querySelector<HTMLElement>('.jump-to-latest-motion');
    if (!control) throw new Error('Jump control missing');
    viewport.scrollTop = viewport.scrollHeight - viewport.clientHeight;
    viewport.dispatchEvent(new Event('scroll'));
    let faded = false;
    for (let frame = 0; frame < 30 && control.isConnected; frame++) {
      await new Promise(requestAnimationFrame);
      const opacity = Number.parseFloat(getComputedStyle(control).opacity);
      faded ||= control.inert && opacity > 0 && opacity < 1;
    }
    return faded;
  });
  expect(faded).toBe(true);
  await expect(timeline.jumpToLatest).toBeHidden();
});

test('shows jump to latest for a sent echo while reading a page back and returns to it', async ({
  app,
  timeline,
  core,
  installRoomCore,
}) => {
  await installRoomCore('ready');
  await app.openRoom('!room:example.test');
  await loadScrollableHistory(core, timeline);
  const subscription = await core.subscription();
  await timeline.scrollAboveBottomAndNotify(
    (await timeline.viewport.evaluate((node) => node.clientHeight)) + 30
  );
  await timeline.waitForScrollSettled();
  await expect.poll(() => timeline.distanceFromBottom()).toBeGreaterThan(0);
  await expect(timeline.jumpToLatest).toBeVisible();

  const body = 'A message sent near latest';
  await app.composer.fill(body);
  await app.composer.press('Enter');
  const echo = {
    ...timelineItem('sent-near-latest', body),
    event_id: null,
    transaction_id: 'txn-sent-near-latest',
    is_own: true,
    send_state: { status: 'sending' as const },
  };
  await core.emitTimelineDiff(subscription, [{ op: 'push_back', value: echo }]);
  await expect(timeline.jumpToLatest).toBeVisible();

  await timeline.jumpToLatest.click();
  await expect.poll(() => timeline.distanceFromBottom()).toBeLessThanOrEqual(1);
  await expect(timeline.itemById('sent-near-latest')).toBeInViewport();
  await expect(timeline.jumpToLatest).toBeHidden();
});

test('a reply target can be jumped to again after scrolling away', async ({
  page,
  app,
  timeline,
  core,
  installRoomCore,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await installRoomCore('ready');
  await app.openRoom('!room:example.test');
  await loadScrollableHistory(core, timeline);

  const target = '$mobile-4:example.test';
  const subscription = await core.subscription();
  await core.emitTimelineDiff(subscription, [
    {
      op: 'push_back',
      value: {
        ...timelineItem('mobile-answer', 'Answering something older'),
        in_reply_to: {
          event_id: target,
          sender: '@bob:example.test',
          sender_mentioned: false,
          sender_name: 'Bob',
          body: 'Mobile history 4',
          fallback: null,
          emotes: [],
        },
      },
    },
  ]);
  await timeline.expectAtLatest('Answering something older');

  const replyChip = timeline.container
    .locator('.item')
    .filter({ hasText: 'Answering something older' })
    .locator('.reply-preview');
  await replyChip.click();

  await expect.poll(() => new URL(page.url()).searchParams.get('event')).toBe(target);
  await timeline.waitForScrollSettled();

  await expect.poll(() => timeline.distanceFromBottom()).toBeGreaterThan(0);
  await expect(timeline.itemByEventId(target)).toBeInViewport();

  await timeline.scrollToBottomAndNotify();
  await timeline.waitForScrollSettled();
  await expect(timeline.itemByEventId(target)).not.toBeInViewport();

  await replyChip.click();
  await timeline.waitForScrollSettled();
  await expect(timeline.itemByEventId(target)).toBeInViewport();
});

test('a reply jump from a permalink context stays on its loaded target', async ({
  page,
  timeline,
  core,
  installRoomCore,
}) => {
  await installRoomCore('ready');
  await page.setViewportSize({ width: 1280, height: 420 });
  await page.goto(
    `/rooms/${encodeURIComponent('!room:example.test')}?event=${encodeURIComponent('$general-2:example.test')}`
  );
  await timeline.expectRevealed({ timeout: 15_000 });
  await expect(page.locator('.message.highlighted')).toContainText('General message 2');

  const target = '$general-3:example.test';
  await core.emitTimelineDiff(await core.subscription(), [
    {
      op: 'push_back',
      value: {
        ...timelineItem('context-answer', 'Answering from a context'),
        in_reply_to: {
          event_id: target,
          sender: '@bob:example.test',
          sender_mentioned: false,
          sender_name: 'Bob',
          body: 'General message 3',
          fallback: null,
          emotes: [],
        },
      },
    },
  ]);
  await timeline.scrollToBottomAndNotify();
  await timeline.waitForScrollSettled();

  await timeline.container
    .locator('.item')
    .filter({ hasText: 'Answering from a context' })
    .locator('.reply-preview')
    .click();

  await expect.poll(() => new URL(page.url()).searchParams.get('event')).toBe(target);
  await timeline.waitForScrollSettled();
  await expect(page.locator('.message.highlighted')).toContainText('General message 3');
  await expect(timeline.itemByEventId(target)).toBeInViewport();
  expect(await core.subscribeCount()).toBe(1);
});

test('returning to the latest message drops the jump target from the address', async ({
  page,
  app,
  timeline,
  core,
  installRoomCore,
}) => {
  await installRoomCore('ready');
  await page.setViewportSize({ width: 1280, height: 420 });
  await app.openRoom('!room:example.test');
  await timeline.expectAtLatest('General message 19');
  const replyTo = (id: string, body: string, target: string) => ({
    ...timelineItem(id, body),
    in_reply_to: {
      event_id: target,
      sender: '@bob:example.test',
      sender_mentioned: false,
      sender_name: 'Bob',
      body: 'Quoted',
      fallback: null,
      emotes: [],
    },
  });
  const subscription = await core.subscription();
  await core.emitTimelineDiff(subscription, [
    {
      op: 'push_back',
      value: replyTo('near-answer', 'Answering near', '$general-19:example.test'),
    },
  ]);
  await timeline.expectAtLatest('Answering near');
  const chip = (body: string) =>
    timeline.container.locator('.item').filter({ hasText: body }).locator('.reply-preview');
  const target = () => new URL(page.url()).searchParams.get('event');

  await chip('Answering near').click();
  await expect.poll(target).toBe('$general-19:example.test');
  await core.emitTimelineDiff(subscription, [
    { op: 'push_back', value: replyTo('far-answer', 'Answering far', '$general-3:example.test') },
  ]);
  await timeline.expectAtLatest('Answering far');
  expect(target()).toBe('$general-19:example.test');
  await expect(page.locator('.message.highlighted')).toContainText('General message 19');

  await chip('Answering far').click();
  await expect.poll(target).toBe('$general-3:example.test');
  await timeline.waitForScrollSettled();
  await expect(timeline.itemByEventId('$general-3:example.test')).toBeInViewport();

  await timeline.scrollToBottomAndNotify();
  await expect.poll(target).toBeNull();
  await expect(page.locator('.message.highlighted')).toHaveCount(0);
  await timeline.expectAtLatest('Answering far');
});
