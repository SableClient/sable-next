const SLOW_FEEDBACK_MS = 300;

/** Runs `onSlow` only once the work outlasts a blink. Call the returned stop when it ends. */
export function whenSlow(onSlow: () => void): () => void {
  const timer = setTimeout(onSlow, SLOW_FEEDBACK_MS);
  return () => {
    clearTimeout(timer);
  };
}
