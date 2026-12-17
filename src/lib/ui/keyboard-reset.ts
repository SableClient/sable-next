import { hasAndroidCompositionQuirk, hasIosKeyboardContextQuirk } from '#lib/platform/input.js';
import { supportsTouch } from '#lib/platform/os.js';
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

function keyboardProxy(top: number, left: number): HTMLTextAreaElement {
  const proxy = document.createElement('textarea');
  proxy.tabIndex = -1;
  proxy.setAttribute('aria-hidden', 'true');
  /* iOS zooms into fields under 16px. */
  proxy.style.cssText = `position:fixed;top:${String(top)}px;left:${String(left)}px;width:1px;height:1px;padding:0;border:0;opacity:0;pointer-events:none;resize:none;font-size:16px`;
  proxy.addEventListener(
    'blur',
    () => {
      proxy.remove();
    },
    { once: true }
  );
  document.body.append(proxy);
  return proxy;
}

/* Mobile webviews only raise the keyboard for focus inside a tap, so this holds it
   open until a field that mounts after the tap takes focus. */
export function raiseKeyboardForNextField(): void {
  if (!supportsTouch()) return;
  keyboardProxy(0, 0).focus({ preventScroll: true });
}

export function restartFieldKeyboard(field: HTMLInputElement | undefined): void {
  if (!field || document.activeElement !== field || !hasKeyboardContextQuirk()) return;
  const box = field.getBoundingClientRect();
  const proxy = keyboardProxy(box.top, box.left);
  restartKeyboard(proxy, (typed) => {
    field.focus({ preventScroll: true });
    if (!typed) return;
    field.setRangeText(typed, field.value.length, field.value.length, 'end');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
