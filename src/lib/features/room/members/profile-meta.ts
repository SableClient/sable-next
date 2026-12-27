import { i18n } from '#lib/i18n.js';
import { formatNowInZone } from '#lib/ui/date-time.js';
import type { AnimalIdentityView } from '#src/generated/protocol';

export function localTimeIn(
  timezone: string | null | undefined
): { time: string; timezone: string } | null {
  if (!timezone) return null;
  const time = formatNowInZone(timezone);
  return time === null ? null : { time, timezone };
}

export function animalLine(animal: AnimalIdentityView | null | undefined): string | null {
  if (!animal) return null;

  let identity: string;
  if (animal.is_animal && animal.has_animal) {
    identity = i18n.t('timeline.animalBoth', { is: animal.is_animal, has: animal.has_animal });
  } else if (animal.is_animal) {
    identity = i18n.t('timeline.animalIs', { is: animal.is_animal });
  } else if (animal.has_animal) {
    identity = i18n.t('timeline.animalHas', { has: animal.has_animal });
  } else {
    return null;
  }

  const need = animal.animal_need ?? 'headpats';
  if (!need) return `${identity}!`;

  return i18n.t('timeline.animalNeed', { identity, need });
}
