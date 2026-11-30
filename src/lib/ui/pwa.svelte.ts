import { MediaQuery } from 'svelte/reactivity';

const LIGHT_THEME_COLOR = '#f4f4f5';
const DARK_THEME_COLOR = '#24232c';

let defaults: Map<string, string> | undefined;
let overlayActive = false;
let observer: MutationObserver | undefined;

function themeColorMetas(): HTMLMetaElement[] {
  return Array.from(document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]'));
}

function metaKey(meta: HTMLMetaElement): string {
  return meta.getAttribute('media') ?? '';
}

function containerBackground(): string | null {
  const color = getComputedStyle(document.body).getPropertyValue('--bg-container').trim();
  if (!color) return null;
  if (
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    !CSS.supports('color', color)
  ) {
    return null;
  }
  return color;
}

function syncThemeColor(): void {
  const metas = themeColorMetas();
  if (metas.length === 0) return;
  if (!defaults) defaults = new Map(metas.map((meta) => [metaKey(meta), meta.content]));

  const color = overlayActive ? containerBackground() : null;
  for (const meta of metas) {
    const next =
      color ??
      defaults.get(metaKey(meta)) ??
      (meta.media.includes('light') ? LIGHT_THEME_COLOR : DARK_THEME_COLOR);
    if (meta.content !== next) meta.content = next;
  }
}

export function setPWAThemeColor(active: boolean): void {
  overlayActive = active;
  syncThemeColor();

  if (!active) {
    observer?.disconnect();
    observer = undefined;
    return;
  }
  if (observer) return;

  observer = new MutationObserver(() => {
    syncThemeColor();
  });
  for (const element of [document.documentElement, document.body]) {
    observer.observe(element, {
      attributes: true,
      attributeFilter: ['class', 'style', 'data-theme'],
    });
  }

  observer.observe(document.head, { childList: true, characterData: true, subtree: true });
}

export function useWindowControlsOverlay() {
  const mq = new MediaQuery('(display-mode: window-controls-overlay)');
  // return
  let active = $state(false);

  $effect(() => {
    const mq = window.matchMedia('(display-mode: window-controls-overlay)');
    active = mq.matches;

    const onChange = (event: MediaQueryListEvent) => {
      active = event.matches;
    };

    mq.addEventListener('change', onChange);
    return () => {
      mq.removeEventListener('change', onChange);
    };
  });

  return {
    get active() {
      return mq.current;
    },
  };
}
