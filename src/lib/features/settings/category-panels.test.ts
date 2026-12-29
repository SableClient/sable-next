// @vitest-environment happy-dom

import { describe, expect, it } from 'vitest';

import { settingsCategories } from '#lib/settings/registry.js';
import { panelsFor } from './category-panels.js';

describe('settings panels', () => {
  it('hide a panel and its search targets together', () => {
    const hidden = { oauth: true, qrGrant: false };
    const shown = { oauth: true, qrGrant: true };
    expect(panelsFor('account', hidden).map((panel) => panel.id)).not.toContain('link-device');
    expect(panelsFor('account', shown).map((panel) => panel.id)).toContain('link-device');

    const account = settingsCategories.find((category) => category.id === 'account');
    const link = account?.targets?.find((target) => target.focusId === 'link-device');
    expect(link?.supported?.(hidden)).toBe(false);
    expect(link?.supported?.(shown)).toBe(true);
  });
});
