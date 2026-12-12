export type SwipeSide = 'start' | 'end';
export type SwipeAction = 'none' | 'activate' | 'postactivate' | 'activatedrelease';

const TRAVEL = 50;
const FRACTION = 0.2;
const LINEAR_LIMIT = 60;
const LINEAR_LIMIT_FRACTION = 0.18;
const MAX_EXCESS = 45;
const EXCESS_DECAY = 40;

export function threshold(height: number): number {
  return Math.min(TRAVEL, height * FRACTION);
}

export function linearLimit(height: number): number {
  return Math.min(LINEAR_LIMIT, height * LINEAR_LIMIT_FRACTION);
}

export function swipeOffset(dragged: number, height: number): number {
  const distance = Math.max(0, dragged);
  const limit = linearLimit(height);
  if (distance <= limit) return distance;

  const excess = distance - limit;
  return limit + MAX_EXCESS * (1 - Math.exp(-excess / EXCESS_DECAY));
}

export function swipeAction(dragged: number, height: number, prev: SwipeAction): SwipeAction {
  return !(prev === 'none') ? 'postactivate' : dragged > threshold(height) ? 'activate' : 'none';
}
