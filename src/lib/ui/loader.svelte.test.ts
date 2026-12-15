// @vitest-environment happy-dom
import { flushSync } from 'svelte';
import { describe, expect, it, vi } from 'vitest';

import { Loader, type LoaderOptions } from './loader.svelte.js';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (cause: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function mount<T>(fetch: () => Promise<T>, options?: LoaderOptions<T>) {
  let loader!: Loader<T>;
  const stop = $effect.root(() => {
    loader = new Loader(fetch, options);
  });
  flushSync();
  return { loader, stop };
}

describe('Loader', () => {
  it('is loading until the first result lands', async () => {
    const pending = deferred<string>();
    const { loader, stop } = mount(() => pending.promise);
    expect(loader.loading).toBe(true);
    expect(loader.data).toBeNull();
    pending.resolve('a');
    await pending.promise;
    expect(loader.loading).toBe(false);
    expect(loader.data).toBe('a');
    stop();
  });

  it('ignores a stale result once a newer load started', async () => {
    const first = deferred<string>();
    const second = deferred<string>();
    const fetch = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { loader, stop } = mount(fetch);
    const newer = loader.load();
    second.resolve('new');
    expect(await newer).toBe(true);
    first.resolve('old');
    await first.promise;
    expect(loader.data).toBe('new');
    stop();
  });

  it('keeps data visible while reloading', async () => {
    const next = deferred<string>();
    const fetch = vi.fn().mockResolvedValueOnce('a').mockReturnValueOnce(next.promise);
    const { loader, stop } = mount(fetch);
    await vi.waitFor(() => {
      expect(loader.data).toBe('a');
    });
    const reload = loader.load();
    expect(loader.data).toBe('a');
    expect(loader.loading).toBe(false);
    expect(loader.refreshing).toBe(true);
    next.resolve('b');
    await reload;
    expect(loader.data).toBe('b');
    expect(loader.refreshing).toBe(false);
    stop();
  });

  it('reports a failure, keeps earlier data, and recovers on retry', async () => {
    const onError = vi.fn();
    const boom = new Error('boom');
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(boom)
      .mockResolvedValueOnce('a')
      .mockRejectedValueOnce(boom);
    const { loader, stop } = mount(fetch, { onError });
    await vi.waitFor(() => {
      expect(loader.failed).toBe(true);
    });
    expect(loader.error).toBe(boom);
    expect(loader.loading).toBe(false);
    expect(onError).toHaveBeenCalledWith(boom);

    expect(await loader.load()).toBe(true);
    expect(loader.failed).toBe(false);
    expect(loader.data).toBe('a');

    expect(await loader.load()).toBe(false);
    expect(loader.failed).toBe(true);
    expect(loader.data).toBe('a');
    stop();
  });

  it('lets a set value win over a fetch that was already in flight', async () => {
    const inflight = deferred<string>();
    const { loader, stop } = mount(() => inflight.promise);
    loader.set('pushed');
    expect(loader.loading).toBe(false);
    inflight.resolve('older');
    await inflight.promise;
    expect(loader.data).toBe('pushed');
    stop();
  });

  it('lets a later load replace a set value', async () => {
    const fetch = vi.fn().mockResolvedValueOnce('a').mockResolvedValueOnce('fresh');
    const { loader, stop } = mount(fetch);
    await vi.waitFor(() => {
      expect(loader.data).toBe('a');
    });
    loader.set('optimistic');
    await loader.load();
    expect(loader.data).toBe('fresh');
    stop();
  });

  it('calls onLoad only for loaded data, not for set', async () => {
    const onLoad = vi.fn();
    const { loader, stop } = mount(() => Promise.resolve('a'), { onLoad });
    await vi.waitFor(() => {
      expect(onLoad).toHaveBeenCalledWith('a');
    });
    loader.set('b');
    expect(onLoad).toHaveBeenCalledTimes(1);
    stop();
  });

  it('reloads on reloadOn change and keeps data', async () => {
    let version = $state(0);
    const next = deferred<string>();
    const fetch = vi.fn().mockResolvedValueOnce('a').mockReturnValueOnce(next.promise);
    const { loader, stop } = mount(fetch, { reloadOn: () => version });
    await vi.waitFor(() => {
      expect(loader.data).toBe('a');
    });
    version = 1;
    flushSync();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(loader.data).toBe('a');
    next.resolve('b');
    await vi.waitFor(() => {
      expect(loader.data).toBe('b');
    });
    stop();
  });

  it('clears data on resetOn change and drops the old scope result', async () => {
    let account = $state('one');
    const old = deferred<string>();
    const fetch = vi.fn().mockReturnValueOnce(old.promise).mockResolvedValueOnce('two-data');
    const { loader, stop } = mount(fetch, { resetOn: () => account });
    account = 'two';
    flushSync();
    expect(loader.data).toBeNull();
    old.resolve('one-data');
    await vi.waitFor(() => {
      expect(loader.data).toBe('two-data');
    });
    stop();
  });

  it('does not fetch while disabled', () => {
    const fetch = vi.fn().mockResolvedValue('a');
    const { stop } = mount(fetch, { enabled: () => false });
    expect(fetch).not.toHaveBeenCalled();
    stop();
  });

  it('ignores a result that lands after the owner is destroyed', async () => {
    const pending = deferred<string>();
    const { loader, stop } = mount(() => pending.promise);
    stop();
    pending.resolve('late');
    await pending.promise;
    expect(loader.data).toBeNull();
  });
});
