import { expect, test } from 'vitest';

import { animalLine, localTimeIn } from './profile-meta.js';

const animal = { is_animal: 'cat', has_animal: null, animal_need: null };

test('asks for headpats unless the profile names another need', () => {
  expect(animalLine(animal)).toContain('headpats');
  expect(animalLine({ ...animal, animal_need: 'naps' })).toContain('naps');
});

test('only exclaims when the need is empty', () => {
  expect(animalLine({ ...animal, animal_need: '' })).toMatch(/cat!$/);
});

test('says nothing without an animal or a timezone', () => {
  expect(animalLine({ is_animal: null, has_animal: null, animal_need: 'naps' })).toBeNull();
  expect(animalLine(null)).toBeNull();
  expect(localTimeIn(null)).toBeNull();
  expect(localTimeIn('Not/AZone')).toBeNull();
});
