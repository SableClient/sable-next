import { describe, expect, it } from 'vitest';
import type { SettingsCategory, SettingsContext } from '#lib/settings/registry.js';
import { searchSettings } from './settings-search.js';

const context: SettingsContext = { oauth: false, qrGrant: false };

const translations: Record<string, string> = {
  'category.notifications': 'Notifications',
  'setting.systemNotifications': 'System notifications',
  'setting.systemNotificationsHint': 'Hands alerts to your operating system.',
  'category.media': 'Media',
  'setting.autoplayGifs': 'Autoplay GIFs',
  'setting.autoplayGifsHint': 'Off shows a preview with a play button.',
  'setting.hidden': 'Hidden feature',
};

function translate(key: string): string {
  return translations[key] ?? key;
}

const categories: SettingsCategory[] = [
  {
    id: 'notifications',
    name: 'category.notifications',
    icon: (() => {}) as unknown as SettingsCategory['icon'],
    sections: [{ id: 'main', name: 'section.main' }],
    items: [
      {
        key: 'systemNotifications',
        section: 'main',
        icon: (() => {}) as unknown as SettingsCategory['icon'],
        name: 'setting.systemNotifications',
        description: 'setting.systemNotificationsHint',
        type: 'boolean',
      },
    ],
  },
  {
    id: 'media',
    name: 'category.media',
    icon: (() => {}) as unknown as SettingsCategory['icon'],
    sections: [{ id: 'main', name: 'section.main' }],
    items: [
      {
        key: 'autoplayGifs',
        section: 'main',
        icon: (() => {}) as unknown as SettingsCategory['icon'],
        name: 'setting.autoplayGifs',
        description: 'setting.autoplayGifsHint',
        type: 'boolean',
      },
      {
        key: 'urlPreviews',
        section: 'main',
        icon: (() => {}) as unknown as SettingsCategory['icon'],
        name: 'setting.hidden',
        type: 'boolean',
        supported: () => false,
      },
    ],
  },
];

describe('searchSettings', () => {
  it('matches on the translated setting name', () => {
    const hits = searchSettings('autoplay', categories, translate, context);
    expect(hits).toHaveLength(1);
    expect(hits[0]?.setting.key).toBe('autoplayGifs');
    expect(hits[0]?.category.id).toBe('media');
  });

  it('matches on the translated description, case-insensitively', () => {
    const hits = searchSettings('OPERATING SYSTEM', categories, translate, context);
    expect(hits.map((hit) => hit.setting.key)).toEqual(['systemNotifications']);
  });

  it('excludes settings the platform does not support', () => {
    const hits = searchSettings('hidden', categories, translate, context);
    expect(hits).toEqual([]);
  });

  it('ranks localized matches first and lists each setting once', () => {
    const localized = (key: string) => (key === 'setting.autoplayGifs' ? 'GIF notifications' : '');
    const english = (key: string) =>
      key === 'setting.autoplayGifs' ? 'GIF notifications' : translate(key);
    const hits = searchSettings('notifications', categories, localized, context, english);
    expect(hits.map((hit) => hit.setting.key)).toEqual(['autoplayGifs', 'systemNotifications']);
  });
});

describe('select option search', () => {
  it('finds a select setting by an option label', async () => {
    const { settingsCategories } = await import('#lib/settings/registry.js');
    const { t } = await import('#lib/i18n.js');
    const hits = searchSettings('Roomy', settingsCategories, t, context);
    expect(hits.some((entry) => entry.setting.key === 'messageSpacing')).toBe(true);
  }, 10_000);
});

describe('custom panel search', () => {
  it.each([
    ['quick CSS', 'appearance', 'quick-css'],
    ['keywords', 'notifications', 'notification-keywords'],
    ['reactions', 'notifications', 'notification-event-reactions'],
    ['mute all', 'notifications', 'notification-master-mute'],
    ['encryption', 'devices', 'encryption-heading'],
    ['reset identity', 'devices', 'encryption-heading'],
    ['backup', 'devices', 'key-backup-heading'],
    ['import', 'devices', 'room-keys-import'],
    ['PluralKit', 'personas', 'settings-personas-pluralkit'],
    ['restore', 'personas', 'settings-personas-backup'],
    ['font', 'appearance', 'font-family'],
  ])('finds %s in %s', async (query, categoryId, focusId) => {
    const { settingsCategories } = await import('#lib/settings/registry.js');
    const { t } = await import('#lib/i18n.js');
    const hits = searchSettings(query, settingsCategories, t, context);
    expect(
      hits.some((hit) => hit.category.id === categoryId && hit.setting.focusId === focusId)
    ).toBe(true);
  });

  it('hides conditional panels until they are enabled', async () => {
    const { settingsCategories } = await import('#lib/settings/registry.js');
    const { preferences } = await import('#lib/settings/preferences.svelte.js');
    const previous = preferences.developerTools;
    const translateAccess = (key: string) =>
      key === 'settings.developerAccessTokenTitle' ? 'Access token' : key;
    try {
      preferences.developerTools = false;
      expect(searchSettings('access token', settingsCategories, translateAccess, context)).toEqual(
        []
      );
      preferences.developerTools = true;
      expect(
        searchSettings('access token', settingsCategories, translateAccess, context).some(
          (hit) => hit.setting.focusId === 'access-token'
        )
      ).toBe(true);
    } finally {
      preferences.developerTools = previous;
    }
  });

  it('hides device linking unless the server uses OAuth and can carry it', async () => {
    const { settingsCategories } = await import('#lib/settings/registry.js');
    const translateLink = (key: string) => (key === 'qrLogin.titleGrant' ? 'Link a device' : key);
    const linked = (oauth: boolean, qrGrant: boolean) =>
      searchSettings('link a device', settingsCategories, translateLink, { oauth, qrGrant }).some(
        (hit) => hit.setting.focusId === 'link-device'
      );
    expect(linked(false, true)).toBe(false);
    expect(linked(true, false)).toBe(false);
    expect(linked(true, true)).toBe(true);
  });
});
