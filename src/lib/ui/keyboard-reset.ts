import { hasAndroidCompositionQuirk, hasIosKeyboardContextQuirk } from '#lib/platform/input.js';
import { afterNextPaint } from '#lib/ui/after-paint.js';

export function hasKeyboardContextQuirk(): boolean {
  return hasIosKeyboardContextQuirk() || hasAndroidCompositionQuirk();
}

export function restartKeyboard(
  proxy: HTMLTextAreaElement,
  refocus: (typed: string) => void
): () => void {
  proxy.focus({ preventScroll: true });
  return afterNextPaint(() => {
    if (document.activeElement !== proxy) return;
    const typed = proxy.value;
    proxy.value = '';
    refocus(typed);
  });
}

export function restartFieldKeyboard(field: HTMLInputElement | undefined): void {
  if (!field || document.activeElement !== field || !hasKeyboardContextQuirk()) return;
  const box = field.getBoundingClientRect();
  const proxy = document.createElement('textarea');
  proxy.tabIndex = -1;
  proxy.setAttribute('aria-hidden', 'true');
  /* iOS zooms into fields under 16px. */
  proxy.style.cssText = `position:fixed;top:${String(box.top)}px;left:${String(box.left)}px;width:1px;height:1px;padding:0;border:0;opacity:0;pointer-events:none;resize:none;font-size:16px`;
  proxy.addEventListener(
    'blur',
    () => {
      proxy.remove();
    },
    { once: true }
  );
  document.body.append(proxy);
  restartKeyboard(proxy, (typed) => {
    field.focus({ preventScroll: true });
    if (!typed) return;
    field.setRangeText(typed, field.value.length, field.value.length, 'end');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
