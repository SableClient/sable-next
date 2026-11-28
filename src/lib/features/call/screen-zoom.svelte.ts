import type { Attachment } from 'svelte/attachments';
import { on } from 'svelte/events';

import { clamp } from '#lib/clamp.js';
import { clampPan, panTowards, pinchSpan, type Vector2 } from '#lib/ui/pan-clamp.js';
import { wheelZoomFactor } from '#lib/ui/wheel-zoom.js';

export const MAX_SCREEN_ZOOM = 8;
const ZOOM_STEP = 0.25;
const PAN_STEP = 40;
const DOUBLE_TAP_MS = 300;
const TAP_SLOP_PX = 10;

/** Zoom and pan for a screen share, measured against the frame that clips the video. */
export class ScreenZoom {
  zoom = $state(1);
  pan = $state.raw<Vector2>({ x: 0, y: 0 });
  dragging = $state(false);
  #frame: HTMLElement | undefined;

  get zoomed(): boolean {
    return this.zoom > 1;
  }

  #clamp(pan: Vector2, zoom = this.zoom): Vector2 {
    if (!this.#frame) return pan;
    const container = { width: this.#frame.clientWidth, height: this.#frame.clientHeight };
    return clampPan(pan, container, {
      width: container.width * zoom,
      height: container.height * zoom,
    });
  }

  /** Zooms towards `point` in client coordinates, or the frame centre. */
  zoomTo(next: number, point?: Vector2): void {
    const target = clamp(next, 1, MAX_SCREEN_ZOOM);
    const pan =
      point && this.#frame
        ? panTowards(this.pan, this.#frame.getBoundingClientRect(), point, this.zoom, target)
        : this.pan;
    this.zoom = target;
    this.pan = this.#clamp(pan, target);
  }

  zoomIn = (): void => {
    this.zoomTo(this.zoom * (1 + ZOOM_STEP));
  };
  zoomOut = (): void => {
    this.zoomTo(this.zoom / (1 + ZOOM_STEP));
  };

  reset = (): void => {
    this.zoom = 1;
    this.pan = { x: 0, y: 0 };
  };

  panBy(dx: number, dy: number): void {
    this.pan = this.#clamp({ x: this.pan.x + dx, y: this.pan.y + dy });
  }

  /** Arrow keys pan and +/- zoom; returns whether the key was used. */
  handleKey(key: string): boolean {
    if (key === '+' || key === '=') this.zoomIn();
    else if (key === '-') this.zoomOut();
    else if (key === '0' && this.zoomed) this.reset();
    else if (!this.zoomed) return false;
    else if (key === 'ArrowLeft') this.panBy(PAN_STEP, 0);
    else if (key === 'ArrowRight') this.panBy(-PAN_STEP, 0);
    else if (key === 'ArrowUp') this.panBy(0, PAN_STEP);
    else if (key === 'ArrowDown') this.panBy(0, -PAN_STEP);
    else return false;
    return true;
  }

  #toggleAt(point: Vector2): void {
    if (this.zoomed) this.reset();
    else this.zoomTo(2, point);
  }

  gestures: Attachment<HTMLElement> = (frame) => {
    this.#frame = frame;
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- gesture bookkeeping, never rendered
    const pointers = new Map<number, Vector2>();
    let drag: { pointerId: number; origin: Vector2; start: Vector2; moved: boolean } | null = null;
    let pinch: { distance: number; zoom: number; center: Vector2 } | null = null;
    let lastTapAt = -Infinity;
    let lastPointerType = '';
    // Set once a pinch or drag moves, until every pointer lifts.
    let claimed = false;

    const point = (event: PointerEvent | MouseEvent): Vector2 => ({
      x: event.clientX,
      y: event.clientY,
    });

    const down = (event: PointerEvent): void => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      lastPointerType = event.pointerType;
      pointers.set(event.pointerId, point(event));
      const span = pinchSpan(pointers.values());
      if (span) {
        pinch = { distance: span.distance, zoom: this.zoom, center: span.center };
        drag = null;
        claimed = true;
        this.dragging = true;
        return;
      }
      if (pointers.size > 1) return;
      drag = { pointerId: event.pointerId, origin: this.pan, start: point(event), moved: false };
      // Captured so a release outside the frame still clears the pointer.
      frame.setPointerCapture(event.pointerId);
      if (this.zoomed) this.dragging = true;
    };

    const move = (event: PointerEvent): void => {
      if (!pointers.has(event.pointerId)) return;
      pointers.set(event.pointerId, point(event));
      const span = pinchSpan(pointers.values());
      if (pinch && span) {
        this.zoomTo(pinch.zoom * (span.distance / pinch.distance), span.center);
        this.panBy(span.center.x - pinch.center.x, span.center.y - pinch.center.y);
        pinch.center = span.center;
        return;
      }
      if (drag?.pointerId !== event.pointerId) return;
      const dx = event.clientX - drag.start.x;
      const dy = event.clientY - drag.start.y;
      if (Math.hypot(dx, dy) > TAP_SLOP_PX) {
        drag.moved = true;
        if (this.zoomed) claimed = true;
      }
      if (this.zoomed) this.pan = this.#clamp({ x: drag.origin.x + dx, y: drag.origin.y + dy });
    };

    const up = (event: PointerEvent): void => {
      if (!pointers.delete(event.pointerId)) return;
      if (pointers.size < 2) pinch = null;
      const ended = drag?.pointerId === event.pointerId ? drag : null;
      if (ended) drag = null;
      const wasClaimed = claimed;
      if (pointers.size === 0) {
        this.dragging = false;
        claimed = false;
      }
      // A drag or pinch must not also count as the tile's tap-to-reveal.
      if (wasClaimed) {
        event.stopPropagation();
        lastTapAt = -Infinity;
        return;
      }
      if (event.type !== 'pointerup' || event.pointerType !== 'touch' || !ended || ended.moved)
        return;
      if (event.timeStamp - lastTapAt < DOUBLE_TAP_MS) {
        lastTapAt = -Infinity;
        event.stopPropagation();
        this.#toggleAt(point(event));
        return;
      }
      lastTapAt = event.timeStamp;
    };

    const wheel = (event: WheelEvent): void => {
      event.preventDefault();
      this.zoomTo(
        this.zoom * wheelZoomFactor(event, event.deltaY, window.innerHeight),
        point(event)
      );
    };

    const resize = new ResizeObserver(() => {
      this.pan = this.#clamp(this.pan);
    });
    resize.observe(frame);

    const offs = [
      on(frame, 'pointerdown', down),
      on(frame, 'pointermove', move),
      on(frame, 'pointerup', up),
      on(frame, 'pointercancel', up),
      on(frame, 'wheel', wheel, { passive: false }),
      // Touch double taps are handled above; some browsers also send dblclick for them.
      on(frame, 'dblclick', (event) => {
        if (lastPointerType !== 'touch') this.#toggleAt(point(event));
      }),
    ];

    return () => {
      for (const off of offs) off();
      resize.disconnect();
      this.#frame = undefined;
      this.dragging = false;
      this.reset();
    };
  };
}
