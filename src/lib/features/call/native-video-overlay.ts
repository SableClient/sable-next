import { on } from 'svelte/events';

import type { CallVideoClip, CallVideoOverlay } from './call-transport';
import { ignoreError } from './call-transport';

type Box = { left: number; top: number; right: number; bottom: number };

const CLIPPING = new Set(['hidden', 'clip', 'auto', 'scroll']);

function clipsOverflow(element: Element): boolean {
  const style = getComputedStyle(element);
  return CLIPPING.has(style.overflowX) || CLIPPING.has(style.overflowY);
}

function paddingBox(element: Element): Box {
  const rect = element.getBoundingClientRect();
  const left = rect.left + element.clientLeft;
  const top = rect.top + element.clientTop;
  return { left, top, right: left + element.clientWidth, bottom: top + element.clientHeight };
}

function shown(element: Element): boolean {
  const style = getComputedStyle(element);
  return style.visibility !== 'hidden' && style.opacity !== '0';
}

/** The part of the slot the page leaves visible: native views ignore CSS clipping and overlays. */
function visibleBox(slot: Element, rect: DOMRect): Box | null {
  const box: Box = {
    left: Math.max(rect.left, 0),
    top: Math.max(rect.top, 0),
    right: Math.min(rect.right, window.innerWidth),
    bottom: Math.min(rect.bottom, window.innerHeight),
  };
  for (
    let parent = slot.parentElement;
    parent && parent !== document.body;
    parent = parent.parentElement
  ) {
    if (!clipsOverflow(parent)) continue;
    const clip = paddingBox(parent);
    box.left = Math.max(box.left, clip.left);
    box.top = Math.max(box.top, clip.top);
    box.right = Math.min(box.right, clip.right);
    box.bottom = Math.min(box.bottom, clip.bottom);
  }
  for (const cover of document.querySelectorAll('[data-native-video-cover]')) {
    if (!shown(cover)) continue;
    const bar = cover.getBoundingClientRect();
    if (bar.bottom <= box.top || bar.top >= box.bottom) continue;
    if (bar.right <= box.left || bar.left >= box.right) continue;
    if (bar.top + bar.bottom > box.top + box.bottom) box.bottom = Math.min(box.bottom, bar.top);
    else box.top = Math.max(box.top, bar.bottom);
  }
  return box.right > box.left && box.bottom > box.top ? box : null;
}

function hidden(slot: Element, box: Box): boolean {
  const top = document.elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2);
  return top === null || (top !== slot && !slot.contains(top));
}

export function nativeVideoSlot(overlay: CallVideoOverlay): (slot: HTMLElement) => () => void {
  return (slot) => {
    let placed = '';

    const report = (): void => {
      if (document.visibilityState !== 'visible') return;
      const rect = slot.getBoundingClientRect();
      const box = visibleBox(slot, rect);
      if (box === null || hidden(slot, box)) {
        if (placed === '') return;
        placed = '';
        overlay.clear().catch(ignoreError);
        return;
      }
      const clip: CallVideoClip = {
        x: box.left,
        y: box.top,
        width: box.right - box.left,
        height: box.bottom - box.top,
      };
      const key = [rect.x, rect.y, rect.width, rect.height, clip.x, clip.y, clip.width, clip.height]
        .map(Math.round)
        .join(',');
      if (key === placed) return;
      placed = key;
      overlay
        .place({
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
          devicePixelRatio: window.devicePixelRatio || 1,
          clip,
        })
        .catch(ignoreError);
    };

    let frame = 0;
    const schedule = (): void => {
      if (frame !== 0) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        report();
      });
    };

    report();
    const resize = new ResizeObserver(schedule);
    resize.observe(slot);
    const intersection = new IntersectionObserver(schedule, {
      threshold: [0, 0.25, 0.5, 0.75, 1],
    });
    intersection.observe(slot);
    const mutation = new MutationObserver(schedule);
    mutation.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'style'],
    });
    const offResize = on(window, 'resize', schedule);
    const offScroll = on(document, 'scroll', schedule, { capture: true, passive: true });
    const offTransition = on(document, 'transitionend', schedule, { capture: true });

    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      intersection.disconnect();
      mutation.disconnect();
      offResize();
      offScroll();
      offTransition();
      overlay.clear().catch(ignoreError);
    };
  };
}
