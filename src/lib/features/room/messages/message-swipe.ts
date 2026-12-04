export type SwipeSide = 'start' | 'end';
export type SwipeAction = 'none' | 'short' | 'long';
export interface SwipeSlots {
  short: boolean;
  long: boolean;
}

const SHORT_TRAVEL = 50;
const SHORT_FRACTION = 0.2;
const LINEAR_LIMIT = 60;
const LINEAR_LIMIT_FRACTION = 0.18;
const LINEAR_LIMIT_LONG = 100;
const LINEAR_LIMIT_LONG_FRACTION = 0.32;
const LONG_TRAVEL = 90;
const MAX_EXCESS = 45;
const EXCESS_DECAY = 40;

export function shortThreshold(width: number): number {
  return Math.min(SHORT_TRAVEL, width * SHORT_FRACTION);
}

export function linearLimit(width: number, hasLong: boolean): number {
  return hasLong
    ? Math.min(LINEAR_LIMIT_LONG, width * LINEAR_LIMIT_LONG_FRACTION)
    : Math.min(LINEAR_LIMIT, width * LINEAR_LIMIT_FRACTION);
}

export function longThreshold(width: number, hasLong: boolean): number {
  return linearLimit(width, hasLong) + LONG_TRAVEL;
}

export function swipeOffset(dragged: number, width: number, hasLong: boolean): number {
  const distance = Math.max(0, dragged);
  const limit = linearLimit(width, hasLong);
  if (distance <= limit) return distance;

  const excess = distance - limit;
  return limit + MAX_EXCESS * (1 - Math.exp(-excess / EXCESS_DECAY));
}

export function swipeAction(dragged: number, width: number, slots: SwipeSlots): SwipeAction {
  if (slots.long && dragged > longThreshold(width, true)) return 'long';
  if (slots.short && dragged > shortThreshold(width)) return 'short';
  return 'none';
}
