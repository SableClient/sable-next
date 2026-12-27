export function cachedLookup<T>(
  label: string,
  lookup: (...args: string[]) => Promise<T | null>
): (...args: string[]) => Promise<T | null> {
  const cache = new Map<string, Promise<T | null>>();
  return (...args) => {
    const key = args.join(' ');
    const cached = cache.get(key);
    if (cached) return cached;
    const pending = lookup(...args).catch((error: unknown) => {
      console.warn(`[sable ${label}] unavailable`, key, error);
      cache.delete(key);
      return null;
    });
    cache.set(key, pending);
    return pending;
  };
}
