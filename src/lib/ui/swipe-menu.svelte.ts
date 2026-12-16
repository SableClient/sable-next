import { on } from 'svelte/events';

import { hapticFeedback } from '#lib/platform/haptics.js';
import { startSwipeGesture, updateSwipeGesture, type SwipeGesture } from '#lib/ui/swipe-gesture.js';
import { armTrailingClickSwallow, releaseTouchClicks } from '#lib/ui/trailing-click.js';

export const DWELL_MS = 250;
const TRAVEL = 50;
const FRACTION = 0.2;

const TARGET = '[data-swipe-item], [data-swipe-scroll]';

type SwipeScroll = 'up' | 'down';

interface SwipeMenuOptions {
  enabled: () => boolean;
  onOpen: () => void;
  onChoose: (id: string) => void;
}

export function swipeThreshold(height: number): number {
  return Math.min(TRAVEL, height * FRACTION);
}

export class SwipeMenu {
  open = $state(false);
  hovered = $state<string | null>(null);
  scrolling = $state<SwipeScroll | null>(null);

  #options: SwipeMenuOptions;
  #gesture: SwipeGesture | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #height = 0;
  #tracking = false;
  #moved = false;
  #root: HTMLElement | undefined;

  constructor(options: SwipeMenuOptions) {
    this.#options = options;
  }

  attach = (node: HTMLElement): (() => void) => {
    const start = (event: TouchEvent): void => {
      this.#endGesture();
      if (!this.#options.enabled()) return;
      this.#gesture = startSwipeGesture(event, 0);
      if (!this.#gesture) return;
      this.#height = node.clientHeight;
      this.#timer = setTimeout(() => {
        this.#activate();
      }, DWELL_MS);
    };

    const move = (event: TouchEvent): void => {
      // Keeps the UI from reading a delayed drag as a swipe back.
      event.stopPropagation();
      if (!this.#gesture) return;

      const update = updateSwipeGesture(this.#gesture, event);
      if (!update) {
        this.#endGesture();
        return;
      }
      if (event.cancelable) event.preventDefault();

      if (!this.#tracking) {
        if (-update.distanceY <= swipeThreshold(this.#height)) return;
        this.#activate();
      }
      this.#moved = true;
      const touch = event.touches[0];
      this.#hover(touch.clientX, touch.clientY);
    };

    const end = (): void => {
      if (this.#tracking && this.#moved) {
        if (this.hovered !== null) {
          releaseTouchClicks();
          this.choose(this.hovered);
        } else {
          this.close();
        }
      }
      this.#endGesture();
    };

    const unsubscribers = [
      on(node, 'touchstart', start, { passive: true }),
      on(node, 'touchmove', move, { passive: false }),
      on(node, 'touchend', end, { passive: true }),
      on(
        node,
        'touchcancel',
        () => {
          this.#endGesture();
        },
        { passive: true }
      ),
    ];

    return () => {
      for (const unsubscribe of unsubscribers) unsubscribe();
      this.#endGesture();
    };
  };

  register = (node: HTMLElement): (() => void) => {
    this.#root = node;
    return () => {
      if (this.#root === node) this.#root = undefined;
    };
  };

  choose(id: string): void {
    this.close();
    this.#options.onChoose(id);
  }

  close(): void {
    this.open = false;
    this.hovered = null;
    this.scrolling = null;
  }

  #activate(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    if (this.#tracking || !this.#gesture) return;
    this.#tracking = true;
    this.open = true;
    hapticFeedback('medium');
    armTrailingClickSwallow();
    this.#options.onOpen();
  }

  #hover(x: number, y: number): void {
    const root = this.#root;
    const target = root
      ? document
          .elementsFromPoint(x, y)
          .find(
            (el): el is HTMLElement =>
              el instanceof HTMLElement && el.matches(TARGET) && root.contains(el)
          )
      : undefined;
    this.hovered = target?.dataset.swipeItem ?? null;
    const scroll = target?.dataset.swipeScroll;
    this.scrolling = scroll === 'up' || scroll === 'down' ? scroll : null;
  }

  #endGesture(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#gesture = undefined;
    this.#tracking = false;
    this.#moved = false;
    this.hovered = null;
    this.scrolling = null;
  }
}
