import { assert, describe, expect, it } from 'vitest';

import { t } from '#lib/i18n.js';
import { settingsCategories, settingsTargets, settingFocusId } from '#lib/settings/registry.js';

import { buildSettingsLink, parseSettingsLink } from '#lib/settings/settings-link.js';
import { settingsLinkLabel } from './settings-link-label';

describe('custom panel links', () => {
  it('keeps the category label when an anchor is unknown', () => {
    expect(settingsLinkLabel({ section: 'appearance', focus: 'unknown' })).toBe(
      t('settings.appearanceTitle')
    );
  });

  it('resolves every custom anchor, including moved links and non-kebab-case IDs', () => {
    const origin = 'https://sable.example';
    for (const category of settingsCategories) {
      for (const target of category.targets ?? []) {
        const focus = target.focusId ?? settingFocusId(target.key);
        const href = buildSettingsLink(origin, 'old-category', focus);
        const parsed = parseSettingsLink(href, origin);
        expect(parsed, focus).toEqual({ section: category.id, focus });
        assert(parsed);
        expect(settingsLinkLabel(parsed), focus).toBe(`${t(category.name)} / ${t(target.name)}`);
      }
    }
  });

  it('assigns each target a unique anchor across all categories', () => {
    const anchors = settingsCategories.flatMap((category) =>
      settingsTargets(category).map((target) => target.focusId ?? settingFocusId(target.key))
    );
    expect(new Set(anchors).size).toBe(anchors.length);
  });
});
