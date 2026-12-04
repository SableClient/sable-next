import { inlineSign } from '#lib/language.svelte.js';
import { EDGE } from '#lib/platform/edge-navigation.js';
import { hapticFeedback } from '#lib/platform/haptics.js';
import { startSwipeGesture, updateSwipeGesture, type SwipeGesture } from '#lib/ui/swipe-gesture.js';

import {
  swipeAction,
  swipeOffset,
  type SwipeAction,
  type SwipeSide,
  type SwipeSlots,
} from './message-swipe';
import { on } from 'svelte/events';

export interface MessageSwipeOptions {
  enabled: () => boolean;
  slots: (side: SwipeSide) => SwipeSlots;
  onSwipe: (side: SwipeSide, action: Exclude<SwipeAction, 'none'>) => void;
}

function fromStartEdge(event: TouchEvent): boolean {
  const x = event.touches[0].clientX;
  return (inlineSign() > 0 ? x : window.innerWidth - x) <= EDGE;
}

export class MessageSwipe {
  /** Positive toward the inline start, negative toward the inline end. */
  offset = $state(0);
  side = $state<SwipeSide>('start');
  action = $state<SwipeAction>('none');
  dragging = $state(false);

  #options: MessageSwipeOptions;
  #gesture: SwipeGesture | undefined;
  #width = 0;
  #slots: SwipeSlots | undefined;
  #fromEdge = false;

  constructor(options: MessageSwipeOptions) {
    this.#options = options;
  }

  attach = (node: HTMLElement): (() => void) => {
    const start = (event: TouchEvent): void => {
      this.#reset();
      if (!this.#options.enabled()) return;

      this.#gesture = startSwipeGesture(event, 0);
      this.#width = node.clientWidth;
      this.#fromEdge = this.#gesture !== undefined && fromStartEdge(event);
    };

    const move = (event: TouchEvent): void => {
      if (!this.#gesture) return;

      const update = updateSwipeGesture(this.#gesture, event);
      if (!update) {
        this.#release(false);
        return;
      }
      if (update.mode !== 'horizontal') return;

      const towardStart = -inlineSign() * update.distanceX;
      if (!this.#slots) {
        if (towardStart === 0) return;
        const side: SwipeSide = towardStart > 0 ? 'start' : 'end';
        const slots = this.#options.slots(side);
        // An edge swipe toward the inline end opens the nav drawer.
        if ((!slots.short && !slots.long) || (side === 'end' && this.#fromEdge)) {
          this.#release(false);
          return;
        }
        this.side = side;
        this.#slots = slots;
      }

      const dragged = this.side === 'start' ? towardStart : -towardStart;
      if (event.cancelable) event.preventDefault();
      // Keeps the thread panel from reading the drag as swipe back.
      if (this.side === 'end') event.stopPropagation();
      this.dragging = true;
      const offset = swipeOffset(dragged, this.#width, this.#slots.long);
      this.offset = this.side === 'start' ? offset : -offset;
      this.#arm(swipeAction(dragged, this.#width, this.#slots));
    };

    const end = (): void => {
      this.#release(true);
    };
    const cancel = (): void => {
      this.#release(false);
    };

    const unsubscribers = [
      on(node, 'touchstart', start, { passive: true }),
      on(node, 'touchmove', move, { passive: false }),
      on(node, 'touchend', end, { passive: true }),
      on(node, 'touchcancel', cancel, { passive: true }),
    ];

    return () => {
      for (const unsubscribe of unsubscribers) unsubscribe();
      this.#reset();
    };
  };

  #arm(next: SwipeAction): void {
    if (next === this.action) return;
    this.action = next;
    if (next === 'none') return;
    hapticFeedback(next === 'long' ? 'medium' : 'light');
  }

  #release(commit: boolean): void {
    const { action, side } = this;
    this.#reset();
    if (commit && action !== 'none') this.#options.onSwipe(side, action);
  }

  #reset(): void {
    this.#gesture = undefined;
    this.#slots = undefined;
    this.#fromEdge = false;
    this.offset = 0;
    this.side = 'start';
    this.action = 'none';
    this.dragging = false;
  }
}
