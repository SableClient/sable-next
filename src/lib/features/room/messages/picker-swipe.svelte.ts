import { inlineSign } from '#lib/language.svelte.js';
import { hapticFeedback } from '#lib/platform/haptics.js';
import { startSwipeGesture, updateSwipeGesture, type SwipeGesture } from '#lib/ui/swipe-gesture.js';

import { swipeAction, swipeOffset, type SwipeAction, type SwipeSide } from './picker-swipe';
import { on } from 'svelte/events';

export interface PickerSwipeOptions {
  enabled: () => boolean;
  onSwipe: (side: SwipeSide, action: Exclude<SwipeAction, 'none'>) => void;
  onHover: (evt: TouchEvent) => void;
}

export class PickerSwipe {
  /** Positive toward the inline start, negative toward the inline end. */
  offset = $state(0);
  side = $state<SwipeSide>('start');
  action = $state<SwipeAction>('none');
  dragging = $state(false);

  #options: PickerSwipeOptions;
  #gesture: SwipeGesture | undefined;
  #height = 0;

  constructor(options: PickerSwipeOptions) {
    this.#options = options;
  }

  attach = (node: HTMLElement): (() => void) => {
    const start = (event: TouchEvent): void => {
      this.#reset();
      if (!this.#options.enabled()) return;

      this.#gesture = startSwipeGesture(event, 0);
      this.#height = node.clientHeight;

      // dwell is disabled because buggy (can cause loss of TouchEvent)
      // setTimeout(() => {
      //   if (this.#gesture !== undefined) {
      //     this.#activate();
      //   }
      // }, 250);
    };

    const move = (event: TouchEvent): void => {
      if (!this.#gesture) return;

      // Keeps the UI from reading a delayed drag as a swipe back.
      event.stopPropagation();

      const update = updateSwipeGesture(this.#gesture, event);
      if (!update) {
        this.#release(false);
        return;
      }
      if (update.mode !== 'vertical') return;

      const towardStart = -inlineSign() * update.distanceY;

      const dragged = this.side === 'start' ? towardStart : -towardStart;
      if (event.cancelable) event.preventDefault();
      this.dragging = true;
      const offset = swipeOffset(dragged, this.#height);
      this.offset = this.side === 'start' ? offset : -offset;
      const action = swipeAction(dragged, this.#height, this.action);
      this.#arm(action);

      if (action === 'activate') {
        this.#activate();
      }

      if (action === 'postactivate') {
        this.#options.onHover(event);
      }
    };

    const end = (): void => {
      if (this.action === 'postactivate') {
        this.action = 'activatedrelease';
      }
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
    hapticFeedback('medium');
  }

  #activate(): void {
    this.#options.onSwipe(this.side, 'activate');
    this.action = 'postactivate';
  }

  #release(commit: boolean): void {
    const { action, side } = this;
    this.#reset();
    if (commit && action !== 'none') this.#options.onSwipe(side, action);
  }

  #reset(): void {
    this.#gesture = undefined;
    this.offset = 0;
    this.side = 'start';
    this.action = 'none';
    this.dragging = false;
  }
}
