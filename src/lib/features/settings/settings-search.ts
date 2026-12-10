import { preferences } from '#lib/settings/preferences.svelte.js';
import {
  settingShown,
  settingsTargets,
  type SettingsTargetDefinition,
  type SettingsCategory,
  type SettingsContext,
  type SettingOption,
} from '#lib/settings/registry.js';

export interface SettingsSearchHit {
  category: SettingsCategory;
  setting: SettingsTargetDefinition;
}

type Translate = (key: string) => string;

function matchesSetting(
  term: string,
  categoryName: string,
  setting: SettingsTargetDefinition,
  translate: Translate
): boolean {
  const matches = (text: string) => text.toLowerCase().includes(term);
  return (
    matches(categoryName) ||
    matches(translate(setting.name)) ||
    (setting.description !== undefined && matches(translate(setting.description))) ||
    (setting.terms?.some((key) => matches(translate(key))) ?? false) ||
    ('options' in setting &&
      (setting.options as SettingOption[]).some((option) =>
        matches(option.literal ? option.label : translate(option.label))
      ))
  );
}

export function searchSettings(
  query: string,
  categories: readonly SettingsCategory[],
  translate: Translate,
  context: SettingsContext,
  translateFallback?: Translate
): SettingsSearchHit[] {
  const term = query.trim().toLowerCase();
  if (!term) return [];

  const hits: SettingsSearchHit[] = [];
  const fallbackHits: SettingsSearchHit[] = [];
  for (const category of categories) {
    const categoryName = translate(category.name);
    const fallbackCategoryName = translateFallback?.(category.name) ?? '';
    for (const setting of settingsTargets(category)) {
      if (setting.supported?.(context) === false || !settingShown(setting, preferences)) continue;

      if (matchesSetting(term, categoryName, setting, translate)) {
        hits.push({ category, setting });
      } else if (
        translateFallback &&
        matchesSetting(term, fallbackCategoryName, setting, translateFallback)
      ) {
        fallbackHits.push({ category, setting });
      }
    }
  }
  return hits.concat(fallbackHits);
}
