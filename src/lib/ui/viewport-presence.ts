import type { Attachment } from 'svelte/attachments';

const listeners = new WeakMap<Element, (visible: boolean) => void>();
let observer: IntersectionObserver | undefined;

/* The implicit root clips against every scrolling ancestor, so this one observer serves the timeline and any other scroller. */
function sharedObserver(): IntersectionObserver {
  observer ??= new IntersectionObserver((entries) => {
    for (const entry of entries) listeners.get(entry.target)?.(entry.isIntersecting);
  });
  return observer;
}

export function viewportPresence(onChange: (visible: boolean) => void): Attachment<HTMLElement> {
  return (node) => {
    if (typeof IntersectionObserver === 'undefined') return;
    const shared = sharedObserver();
    listeners.set(node, onChange);
    shared.observe(node);

    return () => {
      shared.unobserve(node);
      listeners.delete(node);
    };
  };
}
