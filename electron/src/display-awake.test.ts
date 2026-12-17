import { expect, test, vi } from 'vitest';
import { DisplayAwake } from './display-awake';

function harness() {
  const blocker = { start: vi.fn(() => 7), stop: vi.fn() };
  return { blocker, awake: new DisplayAwake(blocker) };
}

test('starts one blocker however often it is asked', () => {
  const { awake, blocker } = harness();
  awake.set(true);
  awake.set(true);
  expect(blocker.start).toHaveBeenCalledTimes(1);
  expect(blocker.start).toHaveBeenCalledWith('prevent-display-sleep');
});

test('stops the blocker it started, once', () => {
  const { awake, blocker } = harness();
  awake.set(false);
  expect(blocker.stop).not.toHaveBeenCalled();
  awake.set(true);
  awake.set(false);
  awake.set(false);
  expect(blocker.stop).toHaveBeenCalledOnce();
  expect(blocker.stop).toHaveBeenCalledWith(7);
});
