import { expect, type Locator, type Page } from '@playwright/test';
import { nextFrames } from '../fixtures/settle';

export class RoomTimeline {
  readonly container: Locator;
  readonly viewport: Locator;
  readonly items: Locator;
  readonly initial: Locator;
  readonly skeleton: Locator;
  readonly empty: Locator;
  readonly loading: Locator;
  readonly jumpToLatest: Locator;
  readonly image: Locator;

  constructor(
    private readonly page: Page,
    readonly supportsWheel = true
  ) {
    this.container = page.locator('.timeline-viewport');
    this.viewport = page.locator('.timeline-viewport .viewport');
    this.items = page.locator('.timeline-viewport .item');
    this.initial = page.locator('.timeline-viewport.initial');
    this.skeleton = page.locator('.timeline-placeholder.initial');
    this.empty = page.locator('.timeline-empty');
    this.loading = page.locator('.timeline-content > .loading');
    this.jumpToLatest = page.locator('.jump-to-latest');
    this.image = page.locator('.timeline-viewport .media-image');
  }

  // Scoped to the timeline: the room list renders the latest message as a
  // preview, so an unscoped lookup matches twice.
  message(body: string): Locator {
    return this.container.getByText(body, { exact: true });
  }

  private anchorTop(itemId: string): Promise<number> {
    return this.itemById(itemId).evaluate(
      (node) => (node.firstElementChild ?? node).getBoundingClientRect().top
    );
  }

  itemById(itemId: string): Locator {
    return this.page.locator(`[data-item-id="${itemId}"]`);
  }

  itemByEventId(eventId: string): Locator {
    return this.page.locator(`[data-event-id="${eventId}"]`);
  }

  itemByIndex(index: number): Locator {
    return this.page.locator(`[data-index="${String(index)}"]`);
  }

  async expectRevealed(options?: { timeout?: number }): Promise<void> {
    await expect(this.container).not.toHaveClass(/initial/, options);
    await expect(this.skeleton).toHaveCount(0, options);
  }

  async trackRebuilds(): Promise<void> {
    await this.page.addInitScript(() => {
      const counter = { value: 0 };
      Object.defineProperty(window, '__e2eTimelineRebuilds', {
        configurable: true,
        get: () => counter.value,
      });
      const seen = new WeakSet<Element>();
      new MutationObserver(() => {
        for (const node of document.querySelectorAll('.timeline-viewport')) {
          if (seen.has(node)) continue;
          seen.add(node);
          counter.value += 1;
        }
      }).observe(document, { childList: true, subtree: true });
    });
  }

  rebuilds(): Promise<number> {
    return this.page.evaluate(() => window.__e2eTimelineRebuilds);
  }

  async waitForScrollSettled(): Promise<void> {
    let previous = Number.NaN;
    await expect
      .poll(
        async () => {
          const current = await this.scrollTop();
          const settled = current === previous;
          previous = current;
          return settled;
        },
        { intervals: [200], timeout: 5_000 }
      )
      .toBe(true);
  }

  visibleItems(): Locator {
    return this.items.filter({ visible: true });
  }

  distanceFromBottom(): Promise<number> {
    return this.viewport.evaluate(
      (element) => element.scrollHeight - element.scrollTop - element.clientHeight
    );
  }

  scrollableHeight(): Promise<number> {
    return this.viewport.evaluate((element) => element.scrollHeight - element.clientHeight);
  }

  footReserve(): Promise<number> {
    return this.viewport.evaluate((element) => {
      const rows = element.querySelector('.window-rows');
      if (!rows) throw new Error('missing timeline window rows');
      return Number.parseFloat(getComputedStyle(rows).paddingBlockEnd);
    });
  }

  /** Mirrors `isNearOldest` in `TimelineHistoryController`. */
  prefetchBand(): Promise<number> {
    return this.viewport.evaluate((element) => element.clientHeight * 2);
  }

  scrollTop(): Promise<number> {
    return this.viewport.evaluate((element) => element.scrollTop);
  }

  async scrollTo(offset: number): Promise<void> {
    await this.viewport.evaluate((element, value) => {
      element.scrollTop = value;
    }, offset);
  }

  async scrollToAndNotify(offset: number): Promise<void> {
    await this.viewport.evaluate((element, value) => {
      element.scrollTop = value;
      element.dispatchEvent(new Event('scroll', { bubbles: true }));
    }, offset);
  }

  async notifyScroll(): Promise<void> {
    await this.viewport.evaluate((element) => {
      element.dispatchEvent(new Event('scroll', { bubbles: true }));
    });
  }

  async scrollToBottomAndNotify(): Promise<void> {
    await this.viewport.evaluate((element) => {
      element.scrollTop = element.scrollHeight - element.clientHeight;
      element.dispatchEvent(new Event('scroll', { bubbles: true }));
    });
  }

  async scrollToMiddleAndNotify(): Promise<void> {
    await this.viewport.evaluate((element) => {
      element.scrollTop = (element.scrollHeight - element.clientHeight) / 2;
      element.dispatchEvent(new Event('scroll', { bubbles: true }));
    });
  }

  async scrollAboveBottomAndNotify(gap: number): Promise<void> {
    await this.viewport.evaluate((element, value) => {
      element.scrollTop = Math.max(0, element.scrollHeight - element.clientHeight - value);
      element.dispatchEvent(new Event('scroll', { bubbles: true }));
    }, gap);
  }

  async wheelUp(distance: number): Promise<void> {
    if (!this.supportsWheel) {
      await this.viewport.evaluate((element, delta) => {
        element.scrollTop = Math.max(0, element.scrollTop + delta);
        element.dispatchEvent(new Event('scroll', { bubbles: true }));
      }, -distance);
      return;
    }
    await this.viewport.hover();
    await this.page.mouse.wheel(0, -distance);
  }

  async wheelDown(distance: number): Promise<void> {
    await this.wheelUp(-distance);
  }

  async dispatchWheel(deltaY: number): Promise<void> {
    await this.viewport.dispatchEvent('wheel', { deltaY });
  }

  offsetOfIndex(index: number): Promise<number> {
    return this.itemByIndex(index).evaluate((element) => {
      const transform = getComputedStyle(element).transform;
      return transform === 'none' ? 0 : new DOMMatrix(transform).m42;
    });
  }

  /**
   * Samples the anchor every frame while `action` runs, to catch jumps between frames.
   */
  async sampleAnchorWhile(
    itemId: string,
    durationMs: number,
    action: () => Promise<void>
  ): Promise<number[]> {
    const sampling = this.viewport.page().evaluate(
      async ({ itemId, durationMs }) => {
        const positions: number[] = [];
        const sample = (): void => {
          const anchor = document.querySelector<HTMLElement>(`[data-item-id="${itemId}"]`);
          positions.push(
            anchor
              ? (anchor.firstElementChild ?? anchor).getBoundingClientRect().top
              : Number.POSITIVE_INFINITY
          );
        };
        sample();
        const deadline = performance.now() + durationMs;
        while (performance.now() < deadline) {
          await new Promise(requestAnimationFrame);
          sample();
        }
        return positions;
      },
      { itemId, durationMs }
    );
    await action();
    return sampling;
  }

  visibleRange(): Promise<[string, string]> {
    return this.viewport.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      const onScreen = Array.from(element.querySelectorAll<HTMLElement>('.item')).filter((item) => {
        const rect = item.getBoundingClientRect();
        return rect.height > 0 && rect.bottom > bounds.top && rect.top < bounds.bottom;
      });
      const first = onScreen.at(0);
      const last = onScreen.at(-1);
      if (!first || !last) throw new Error('no timeline item on screen');
      return [first.innerText.trim(), last.innerText.trim()];
    });
  }

  async anchorAt(nth: number, { visibleOnly = false } = {}): Promise<TimelineAnchor> {
    return this.anchorOf(visibleOnly ? this.visibleItems().nth(nth) : this.items.nth(nth));
  }

  anchorOfItem(itemId: string): Promise<TimelineAnchor> {
    return this.anchorOf(this.itemById(itemId));
  }

  private anchorOf(locator: Locator): Promise<TimelineAnchor> {
    return locator.evaluate((node) => {
      const itemId = node.getAttribute('data-item-id');
      if (!itemId) throw new Error('timeline item has no data-item-id');
      if (node.getClientRects().length === 0)
        throw new Error(`timeline item ${itemId} has no bounds`);
      return { itemId, y: (node.firstElementChild ?? node).getBoundingClientRect().top };
    });
  }

  eventIdAboveViewport(): Promise<string | null> {
    return this.viewport.evaluate((element) => {
      const top = element.getBoundingClientRect().top;
      const rows = Array.from(element.querySelectorAll<HTMLElement>('.item[data-event-id]'));
      return (
        rows.findLast((row) => row.getBoundingClientRect().bottom <= top)?.dataset.eventId ?? null
      );
    });
  }

  // A partially clipped row shifts on its own as history lands, so an anchor
  // has to be one the viewport already contains whole.
  async fullyVisibleAnchor({ skip = 0 } = {}): Promise<TimelineAnchor> {
    const deadline = Date.now() + 5_000;
    for (;;) {
      const itemId = await this.viewport.evaluate((element, offset) => {
        const bounds = element.getBoundingClientRect();
        const rows = Array.from(
          element.querySelectorAll<HTMLElement>('.item[data-event-id]')
        ).filter((item) => {
          const rect = item.getBoundingClientRect();
          return rect.top >= bounds.top && rect.bottom <= bounds.bottom;
        });
        return rows[offset]?.dataset.itemId;
      }, skip);
      if (itemId !== undefined) {
        const box = await this.itemById(itemId).boundingBox();
        if (box) return { itemId, y: await this.anchorTop(itemId) };
      }
      if (Date.now() > deadline) {
        throw new Error(
          `timeline rendered no fully visible anchor with stable bounds (skip ${String(skip)})`
        );
      }
      await nextFrames(this.page, 3);
    }
  }

  // The local echo and the confirmed event coexist until the SDK dedupes them,
  // so the message is briefly rendered twice.
  async expectMessageSettled(body: string, { timeout = 30_000 } = {}): Promise<void> {
    await expect(this.message(body)).toHaveCount(1, { timeout });
    // The viewport stays hidden until the initial anchor lands, which is the
    // slow part under load, so this gets the same budget as the count.
    await expect(this.message(body).first()).toBeVisible({ timeout });
  }

  async expectAnchorHeld(anchor: TimelineAnchor, { tolerance = 0.5 } = {}): Promise<void> {
    await expect
      .poll(
        async () => {
          const box = await this.itemById(anchor.itemId).boundingBox();
          return box
            ? Math.abs((await this.anchorTop(anchor.itemId)) - anchor.y)
            : Number.POSITIVE_INFINITY;
        },
        { message: `anchor ${anchor.itemId} left ${String(anchor.y)}` }
      )
      .toBeLessThanOrEqual(tolerance);
  }

  async expectAtLatest(lastBody: string): Promise<void> {
    const lastItem = this.message(lastBody);
    await expect(lastItem).toBeVisible();
    await expect.poll(() => this.distanceFromBottom()).toBe(0);

    const itemBox = await lastItem.boundingBox();
    const viewportBox = await this.viewport.boundingBox();
    expect(itemBox).not.toBeNull();
    expect(viewportBox).not.toBeNull();
    expect((itemBox?.y ?? 0) + (itemBox?.height ?? 0)).toBeLessThanOrEqual(
      (viewportBox?.y ?? 0) + (viewportBox?.height ?? 0) + 2
    );
    expect(itemBox?.y).toBeGreaterThanOrEqual((viewportBox?.y ?? 0) - 2);
  }
}

export type TimelineAnchor = {
  itemId: string;
  y: number;
};
