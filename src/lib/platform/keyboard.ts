import { on } from 'svelte/events';

import { isEditableTarget } from '#lib/ui/shortcuts/binding.js';
import { startSwipeGesture, updateSwipeGesture, type SwipeGesture } from '#lib/ui/swipe-gesture.js';
import { setKeyboardInset } from '#lib/ui/titlebar-inset.svelte.js';

import { hasIosKeyboardContextQuirk } from './input.js';

export function dismissKeyboardOnScroll(node: HTMLElement): () => void {
  // Android chat apps keep the keyboard up while the message list scrolls.
  if (document.documentElement.dataset.tauriOs === 'android') return () => {};
  let gesture: SwipeGesture | undefined;
  let field: HTMLElement | null = null;

  const reset = (): void => {
    gesture = undefined;
    field = null;
  };
  const start = (event: TouchEvent): void => {
    reset();
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !isEditableTarget(active) || node.contains(active))
      return;
    field = active;
    gesture = startSwipeGesture(event, 0);
  };
  const move = (event: TouchEvent): void => {
    if (!gesture) return;
    const update = updateSwipeGesture(gesture, event);
    if (update?.mode === 'pending') return;
    if (update?.mode === 'vertical' && !event.defaultPrevented && field === document.activeElement)
      field?.blur();
    reset();
  };

  const stop = [
    on(node, 'touchstart', start, { passive: true }),
    on(node, 'touchmove', move, { passive: true }),
    on(node, 'touchend', reset, { passive: true }),
    on(node, 'touchcancel', reset, { passive: true }),
  ];
  return () => {
    for (const off of stop) off();
    reset();
  };
}

// Android resizes the webview for the IME, so the keyboard is open while the
// window is shorter than the tallest height seen at the same width.
function trackAndroidKeyboard(): { shown: () => boolean; stop: () => void } {
  const tallest = new Map<number, number>();
  const measure = (): void => {
    const height = tallest.get(window.innerWidth) ?? 0;
    if (window.innerHeight > height) tallest.set(window.innerWidth, window.innerHeight);
  };
  measure();
  return {
    shown: () => {
      measure();
      return window.innerHeight < (tallest.get(window.innerWidth) ?? 0) - 100;
    },
    stop: on(window, 'resize', measure),
  };
}

/**
 * Chromium shows the IME on any tap while an editable is focused, so a
 * keyboard dismissed without blurring would pop up again: let the tap blur it.
 */
export function keepKeyboardOnTap(node: HTMLElement): () => void {
  let touchedAt = -Infinity;
  const android =
    document.documentElement.dataset.tauriOs === 'android' ? trackAndroidKeyboard() : undefined;
  const keyboardShown = (): boolean =>
    android ? android.shown() : softwareKeyboardShown() !== false;

  const touched = (): void => {
    touchedAt = performance.now();
  };
  const press = (event: MouseEvent): void => {
    if (performance.now() - touchedAt > 1000) return;
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !isEditableTarget(active) || node.contains(active))
      return;
    const target = event.target;
    if (target instanceof HTMLElement && (isEditableTarget(target) || target.closest('label')))
      return;
    if (!keyboardShown()) return;
    event.preventDefault();
  };

  const stop = [on(node, 'touchend', touched, { passive: true }), on(node, 'mousedown', press)];
  return () => {
    for (const off of stop) off();
    android?.stop();
  };
}

function keyboardInset(viewport: VisualViewport): number {
  const scale = viewport.scale || 1;
  const offset = scale === 1 ? viewport.offsetTop : 0;
  return Math.max(0, Math.round(window.innerHeight - (viewport.height * scale + offset)));
}

/** Null where it cannot be measured: Android resizes the native webview for the IME. */
export function softwareKeyboardShown(): boolean | null {
  if (document.documentElement.dataset.tauriOs === 'android') return null;
  const viewport = window.visualViewport;
  const height = document.documentElement.clientHeight;
  return viewport ? Math.round(height - viewport.height * (viewport.scale || 1)) > 0 : null;
}

export function resetDocumentScroll(): void {
  const scroller = document.scrollingElement;
  if (!scroller || window.scrollY === 0) return;
  if (scroller.scrollHeight > scroller.clientHeight + 1) return;
  window.scrollTo(0, 0);
}

function revealFocusedField(viewport: VisualViewport): void {
  const scroller = document.scrollingElement;
  const field = document.activeElement;
  if (!scroller || scroller.scrollHeight <= scroller.clientHeight + 1) return;
  if (!(field instanceof HTMLElement) || !field.matches('input, textarea, [contenteditable]'))
    return;
  const { top, bottom } = field.getBoundingClientRect();
  const visibleTop = viewport.offsetTop;
  const visibleBottom = visibleTop + viewport.height;
  if (top >= visibleTop && bottom <= visibleBottom) return;
  window.scrollBy(0, (top + bottom - visibleTop - visibleBottom) / 2);
}

export function trackKeyboardInset(): () => void {
  const os = document.documentElement.dataset.tauriOs;
  // Android resizes the native webview for the IME. iOS overlays it instead,
  // so viewport-fixed surfaces need VisualViewport's keyboard inset.
  if (os === 'android') return () => {};

  const viewport = window.visualViewport;
  if (!viewport) return () => {};

  const opensWithoutResize = os === 'ios' || hasIosKeyboardContextQuirk();
  let frame = 0;
  let settleFrame = 0;
  let last = -1;

  const write = (): void => {
    frame = 0;
    resetDocumentScroll();
    const inset = keyboardInset(viewport);
    if (inset === last) return;
    last = inset;
    setKeyboardInset(inset);
    document.documentElement.style.setProperty('--keyboard-height', `${String(inset)}px`);
  };

  const schedule = (): void => {
    if (frame) return;
    frame = requestAnimationFrame(write);
  };

  const settle = (): void => {
    if (!opensWithoutResize) return;
    cancelAnimationFrame(settleFrame);
    const until = performance.now() + 1000;
    const step = (): void => {
      write();
      if (performance.now() < until) {
        settleFrame = requestAnimationFrame(step);
      } else {
        settleFrame = 0;
        revealFocusedField(viewport);
      }
    };
    settleFrame = requestAnimationFrame(step);
  };

  write();
  const stopResize = on(viewport, 'resize', schedule);
  const stopScroll = on(viewport, 'scroll', schedule);
  const stopWindowScroll = on(window, 'scroll', schedule);
  const stopFocusIn = on(window, 'focusin', settle);
  const stopFocusOut = on(window, 'focusout', settle);

  return () => {
    if (frame) cancelAnimationFrame(frame);
    cancelAnimationFrame(settleFrame);
    stopResize();
    stopScroll();
    stopWindowScroll();
    stopFocusIn();
    stopFocusOut();
    setKeyboardInset(0);
    document.documentElement.style.removeProperty('--keyboard-height');
  };
}
