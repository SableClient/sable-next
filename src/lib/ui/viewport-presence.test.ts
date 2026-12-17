import { afterEach, expect, test, vi } from 'vitest';

const original = globalThis.IntersectionObserver;

afterEach(() => {
  globalThis.IntersectionObserver = original;
  vi.resetModules();
});

async function stubbed() {
  const instances: {
    callback: IntersectionObserverCallback;
    observe: ReturnType<typeof vi.fn>;
    unobserve: ReturnType<typeof vi.fn>;
  }[] = [];
  globalThis.IntersectionObserver = class {
    observe = vi.fn();
    unobserve = vi.fn();
    constructor(public callback: IntersectionObserverCallback) {
      instances.push(this);
    }
  } as unknown as typeof IntersectionObserver;
  const { viewportPresence } = await import('./viewport-presence.js');
  return { instances, viewportPresence };
}

test('every element shares one observer and hears only its own changes', async () => {
  const { instances, viewportPresence } = await stubbed();
  const first = {} as HTMLElement;
  const second = {} as HTMLElement;
  const onFirst = vi.fn();
  const onSecond = vi.fn();

  viewportPresence(onFirst)(first);
  viewportPresence(onSecond)(second);
  instances[0].callback(
    [{ target: first, isIntersecting: false }] as unknown as IntersectionObserverEntry[],
    {} as never
  );

  expect(instances).toHaveLength(1);
  expect(onFirst).toHaveBeenCalledExactlyOnceWith(false);
  expect(onSecond).not.toHaveBeenCalled();
});

test('a removed element stops being observed and heard', async () => {
  const { instances, viewportPresence } = await stubbed();
  const node = {} as HTMLElement;
  const onChange = vi.fn();

  const cleanup = viewportPresence(onChange)(node) as () => void;
  cleanup();
  instances[0].callback(
    [{ target: node, isIntersecting: true }] as unknown as IntersectionObserverEntry[],
    {} as never
  );

  expect(instances[0].unobserve).toHaveBeenCalledWith(node);
  expect(onChange).not.toHaveBeenCalled();
});
