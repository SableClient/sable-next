import { invoke } from '@tauri-apps/api/core';

import { isIos } from './os.js';

const SIDES = ['top', 'right', 'left'] as const;

export function trackTopBarInsets(): () => void {
  if (!isIos()) return () => {};
  const root = document.documentElement;
  const clear = (): void => {
    for (const side of SIDES) root.style.removeProperty(`--top-bar-inset-${side}`);
  };
  const apply = (): void => {
    invoke<[number, number, number] | null>('top_bar_insets').then(
      (insets) => {
        if (!insets) {
          clear();
          return;
        }
        SIDES.forEach((side, index) => {
          root.style.setProperty(`--top-bar-inset-${side}`, `${String(insets[index])}px`);
        });
      },
      (error: unknown) => {
        console.debug('[sable safe-area] top bar insets unavailable', error);
      }
    );
  };
  apply();
  window.addEventListener('resize', apply);
  return () => {
    window.removeEventListener('resize', apply);
    clear();
  };
}
