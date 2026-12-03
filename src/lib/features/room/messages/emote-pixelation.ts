import { preferences } from '#lib/settings/preferences.svelte.js';
import { pixelatedImage } from '#lib/ui/pixelated.js';

const watched = new WeakSet<HTMLImageElement>();
let observer: ResizeObserver | undefined;

function pixelate(entries: ResizeObserverEntry[]): void {
  for (const { target, contentBoxSize } of entries) {
    if (!(target instanceof HTMLImageElement) || !target.complete) continue;
    const [{ inlineSize: width, blockSize: height }] = contentBoxSize;
    target.classList.toggle(
      'pixelated',
      pixelatedImage(preferences.pixelatedImages, target.naturalWidth, target.naturalHeight, {
        width,
        height,
      })
    );
  }
}

export function watchEmotePixelation(image: HTMLImageElement): () => void {
  observer ??= new ResizeObserver(pixelate);
  watched.add(image);
  observer.observe(image);
  return () => {
    watched.delete(image);
    observer?.unobserve(image);
  };
}

export function remeasureEmote(image: HTMLImageElement): void {
  if (!observer || !watched.has(image)) return;
  observer.unobserve(image);
  observer.observe(image);
}
