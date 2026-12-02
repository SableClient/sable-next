import { expect } from 'vitest';

/** Lists absolutely positioned descendants of `root` whose containing block lies outside their
    nearest scroller, so they stretch an outer scroller instead of being clipped by their own. */
export function escapedFromScroller(root: HTMLElement): string[] {
  const escaped: string[] = [];
  for (const element of root.querySelectorAll<HTMLElement>('*')) {
    if (getComputedStyle(element).position !== 'absolute') continue;
    const containingBlock = element.offsetParent;
    if (!containingBlock) continue;
    for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
      if (ancestor === containingBlock) break;
      const style = getComputedStyle(ancestor);
      if (/auto|scroll/.test(style.overflowX + style.overflowY)) {
        escaped.push(
          `${element.tagName.toLowerCase()}.${element.className} in ${ancestor.className}`
        );
        break;
      }
    }
  }
  return escaped;
}

/** Asserts that `list` scrolls and nothing between it and its dialog frame does. */
export function expectScrollsInsideFrame(list: HTMLElement): void {
  const frame = list.closest<HTMLElement>('.dialog-content');
  if (!frame) throw new Error('the list is not inside a dialog frame');
  for (let element = list.parentElement; element; element = element.parentElement) {
    expect(element.scrollHeight).toBeLessThanOrEqual(element.clientHeight);
    if (element === frame) break;
  }
  expect(list.scrollHeight).toBeGreaterThan(list.clientHeight);
  expect(escapedFromScroller(frame)).toEqual([]);
}
