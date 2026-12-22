import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'RGAAv4'];

export type KnownViolation = { rule: string; html: RegExp; reason: string };

export async function violations(
  page: Page,
  { scope, known = [] }: { scope?: string; known?: KnownViolation[] } = {}
) {
  const builder = new AxeBuilder({ page }).withTags(TAGS);
  const result = await (scope ? builder.include(scope) : builder).analyze();
  return result.violations
    .map((violation) => ({
      id: violation.id,
      nodes: violation.nodes
        .filter(
          (node) =>
            !known.some((entry) => entry.rule === violation.id && entry.html.test(node.html))
        )
        .map((node) => node.target.join(' ')),
    }))
    .filter((violation) => violation.nodes.length > 0);
}

/** Elements Tab reaches inside `region`, as short descriptions. */
export function tabStops(region: Locator): Promise<string[]> {
  return region.evaluate((root) =>
    [
      ...root.querySelectorAll<HTMLElement>(
        'a[href], button, input, select, textarea, summary, [contenteditable="true"], [tabindex]'
      ),
    ]
      .filter(
        (element) =>
          element.tabIndex >= 0 &&
          !element.matches(':disabled') &&
          element.checkVisibility({ visibilityProperty: true })
      )
      .map(
        (element) =>
          `${element.tagName.toLowerCase()} "${(element.getAttribute('aria-label') ?? element.textContent).trim().slice(0, 40)}"`
      )
  );
}

export async function tabTo(page: Page, target: Locator, limit = 30): Promise<void> {
  for (let presses = 0; presses < limit; presses += 1) {
    await page.keyboard.press('Tab');
    if (await target.evaluate((element) => element === document.activeElement)) return;
  }
  throw new Error(`Tab did not reach ${target.toString()} within ${String(limit)} presses`);
}

export async function recordAnnouncements(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const spoken: string[] = [];
    const last = new WeakMap<Element, string>();
    Object.defineProperty(window, '__e2eAnnouncements', { value: spoken });
    const selector = '[aria-live]:not([aria-live="off"]), [role="status"], [role="alert"]';
    const hear = (region: Element) => {
      const text = region.textContent.trim();
      if (last.get(region) === text) return;
      last.set(region, text);
      if (text !== '') spoken.push(text);
    };
    new MutationObserver((records) => {
      const regions = new Set<Element>();
      for (const { target, addedNodes } of records) {
        const element = target instanceof Element ? target : target.parentElement;
        const region = element?.closest(selector);
        if (region) regions.add(region);
        for (const node of addedNodes) {
          if (!(node instanceof Element)) continue;
          if (node.matches(selector)) regions.add(node);
          for (const nested of node.querySelectorAll(selector)) regions.add(nested);
        }
      }
      for (const region of regions) hear(region);
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  return () =>
    page.evaluate(() => (window as unknown as { __e2eAnnouncements: string[] }).__e2eAnnouncements);
}
