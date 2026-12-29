import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('setting sections', () => {
  it('file every row under a section its category declares', async () => {
    const { settingsCategories } = await import('./registry');
    for (const category of settingsCategories) {
      const declared = new Set(category.sections.map((section) => section.id));
      for (const item of category.items) {
        expect(declared, `${category.id}: ${item.key}`).toContain(item.section);
      }
    }
  });
});

describe('select settings', () => {
  it('survive sanitization for every option value the registry declares', async () => {
    const [{ settingsCategories }, { preferences }, { sanitize }] = await Promise.all([
      import('./registry'),
      import('./preferences.svelte'),
      import('./definitions'),
    ]);
    const base = { ...preferences };

    for (const category of settingsCategories) {
      for (const item of category.items) {
        if (item.type !== 'select') continue;
        for (const option of item.options) {
          const stored: Record<string, unknown> = { [item.key]: option.value };
          expect(sanitize(stored, base)[item.key], `${item.key} = ${option.value}`).toBe(
            option.value
          );
        }
      }
    }
  });
});
