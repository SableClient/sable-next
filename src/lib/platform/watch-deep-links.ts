import { currentDeepLinks, deliversDeepLinks, subscribeDeepLinks } from './deep-links';

/** Runs for every launch and later link that `parse` recognises. */
export function watchDeepLinks<T>(
  parse: (url: string) => T | null,
  run: (value: T) => void,
  failureMessage: string
): () => void {
  if (!deliversDeepLinks()) return () => {};
  let stopped = false;
  let unsubscribe: (() => void) | undefined;
  const receive = (urls: string[]): void => {
    if (stopped) return;
    for (const url of urls) {
      const value = parse(url);
      if (value !== null) run(value);
    }
  };
  void subscribeDeepLinks(receive)
    .then(async (stop) => {
      if (stopped) {
        stop();
        return;
      }
      unsubscribe = stop;
      receive(await currentDeepLinks((url) => parse(url) !== null));
    })
    .catch((error: unknown) => {
      console.warn(failureMessage, error);
    });
  return () => {
    stopped = true;
    unsubscribe?.();
  };
}
