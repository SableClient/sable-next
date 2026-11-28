import { clamp } from '#lib/clamp.js';

export interface Size {
  width: number;
  height: number;
}

export interface Vector2 {
  x: number;
  y: number;
}

export function clampPan(pan: Vector2, container: Size, content: Size): Vector2 {
  const maxX = Math.max(0, (content.width - container.width) / 2);
  const maxY = Math.max(0, (content.height - container.height) / 2);
  return {
    x: clamp(pan.x, -maxX, maxX) || 0,
    y: clamp(pan.y, -maxY, maxY) || 0,
  };
}

interface Frame extends Size {
  x: number;
  y: number;
}

/** The pan that keeps `point` (client coordinates) under the pointer while zooming from `from` to `to`. */
export function panTowards(
  pan: Vector2,
  frame: Frame,
  point: Vector2,
  from: number,
  to: number
): Vector2 {
  const growth = to / from - 1;
  return {
    x: pan.x + (frame.width / 2 - (point.x - frame.x - pan.x)) * growth,
    y: pan.y + (frame.height / 2 - (point.y - frame.y - pan.y)) * growth,
  };
}

export function pinchSpan(points: Iterable<Vector2>): { distance: number; center: Vector2 } | null {
  const pair = [...points];
  if (pair.length !== 2) return null;
  const [first, second] = pair as [Vector2, Vector2];
  return {
    distance: Math.hypot(second.x - first.x, second.y - first.y),
    center: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
  };
}
