type Size = { width: number; height: number };

const observers = new Set<FakeResizeObserver>();

class FakeResizeObserver {
  readonly targets = new Set<Element>();

  constructor(private readonly callback: ResizeObserverCallback) {
    observers.add(this);
  }

  observe(target: Element): void {
    this.targets.add(target);
  }

  unobserve(target: Element): void {
    this.targets.delete(target);
  }

  disconnect(): void {
    this.targets.clear();
  }

  deliver(sizeOf: (target: Element) => Size): void {
    const entries = [...this.targets].map((target): ResizeObserverEntry => {
      const { width, height } = sizeOf(target);
      const box = [{ inlineSize: width, blockSize: height }];
      return {
        target,
        contentRect: new DOMRectReadOnly(0, 0, width, height),
        contentBoxSize: box,
        borderBoxSize: box,
        devicePixelContentBoxSize: box,
      };
    });
    if (entries.length > 0) this.callback(entries, this);
  }
}

export function fakeResizeObserver(): { resize: (sizeOf: (target: Element) => Size) => void } {
  globalThis.ResizeObserver = FakeResizeObserver;
  return {
    resize: (sizeOf) => {
      for (const observer of observers) observer.deliver(sizeOf);
    },
  };
}
