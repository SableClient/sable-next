import { describe, expect, it } from 'vitest';

import {
  fittingPillCount,
  preferredPronouns,
  pronounPillLimit,
  splitDisplayNamePronouns,
  splitPluralkitNamePronouns,
  visiblePronouns,
  withDisplayNamePronouns,
} from './pronouns';

const set = (summary: string, language: string | null) => ({ summary, language });

describe('splitDisplayNamePronouns', () => {
  it('splits a parenthesised pronoun set out of the name', () => {
    expect(splitDisplayNamePronouns('sugary (she/it)')).toEqual({
      name: 'sugary',
      pronouns: [set('she/it', null)],
    });
  });

  it('detects a bracketed set anywhere in the name', () => {
    expect(splitDisplayNamePronouns('[they/them/theirs] sugary ✨')).toEqual({
      name: 'sugary ✨',
      pronouns: [set('they/them/theirs', null)],
    });
    expect(splitDisplayNamePronouns('sugary (she/it) ✨')).toEqual({
      name: 'sugary ✨',
      pronouns: [set('she/it', null)],
    });
  });

  it('keeps a name that is only a pronoun set', () => {
    expect(splitDisplayNamePronouns('(she/it)')).toEqual({ name: '(she/it)', pronouns: [] });
  });

  it('ignores parentheticals that are not pronoun sets', () => {
    for (const name of ['sugary ()', 'sugary (2019)', 'sugary (away)', 'sugary (a/b/c/d)']) {
      expect(splitDisplayNamePronouns(name)).toEqual({ name, pronouns: [] });
    }
  });
});

describe('splitPluralkitNamePronouns', () => {
  it('collects every group and the sets inside a group', () => {
    expect(splitPluralkitNamePronouns('sugary (she/her) [it/its, they/them]')).toEqual({
      name: 'sugary',
      pronouns: [set('she/her', null), set('it/its', null), set('they/them', null)],
    });
  });

  it('leaves a group that is not entirely pronoun sets in the name', () => {
    expect(splitPluralkitNamePronouns('sugary (she/her, away)')).toEqual({
      name: 'sugary (she/her, away)',
      pronouns: [],
    });
  });
});

describe('withDisplayNamePronouns', () => {
  it('appends a set from the name that the profile lacks', () => {
    expect(withDisplayNamePronouns([set('she/her', 'en')], [set('they/them', null)])).toEqual([
      set('she/her', 'en'),
      set('they/them', null),
    ]);
  });
});

describe('preferredPronouns', () => {
  it('keeps only the sets tagged with the reader language', () => {
    const pronouns = [set('they/them', 'en'), set('iel', 'fr'), set('sie', 'de')];
    expect(preferredPronouns(pronouns, 'fr-FR')).toEqual([set('iel', 'fr')]);
  });

  it('treats an untagged set as English', () => {
    expect(preferredPronouns([set('they/them', null), set('iel', 'fr')], 'en')).toEqual([
      set('they/them', null),
    ]);
  });

  it('falls back to every set when the language matches nothing', () => {
    const pronouns = [set('iel', 'fr'), set('sie', 'de')];
    expect(preferredPronouns(pronouns, 'ja')).toEqual(pronouns);
  });
});

describe('visiblePronouns', () => {
  it('caps the pills at three and reports the rest as overflow', () => {
    const pronouns = [
      set('they/them', 'en'),
      set('she/her', 'en'),
      set('he/him', 'en'),
      set('it/its', 'en'),
    ];
    expect(visiblePronouns(pronouns, { language: 'en' })).toEqual({
      visible: pronouns.slice(0, 3),
      overflow: [set('it/its', 'en')],
    });
  });

  it('caps after the language preference, not before it', () => {
    const pronouns = [
      set('sie', 'de'),
      set('elle', 'fr'),
      set('iel', 'fr'),
      set('they/them', 'en'),
    ];
    expect(visiblePronouns(pronouns, { language: 'fr', limit: 1 })).toEqual({
      visible: [set('elle', 'fr')],
      overflow: [set('iel', 'fr')],
    });
  });

  it('reads an unlimited pill count off the preference', () => {
    const pronouns = [
      set('she/her', 'en'),
      set('they/them', 'en'),
      set('he/him', 'en'),
      set('it/its', 'en'),
    ];
    expect(visiblePronouns(pronouns, { language: 'en', limit: pronounPillLimit('all') })).toEqual({
      visible: pronouns,
      overflow: [],
    });
  });
});

describe('fittingPillCount', () => {
  const widths = [50, 60, 70];

  it('reserves room for the overflow pill when pills are hidden', () => {
    expect(fittingPillCount(widths, 20, 4, 130)).toBe(1);
    expect(fittingPillCount(widths, 20, 4, 138)).toBe(2);
  });

  it('shows nothing when not even one pill and the overflow pill fit', () => {
    expect(fittingPillCount(widths, 20, 4, 73)).toBe(0);
  });

  it('counts the gap between pills and before the overflow pill', () => {
    expect(fittingPillCount([10, 10, 10], 10, 0, 39)).toBe(3);
    expect(fittingPillCount([10, 10, 10], 10, 5, 39)).toBe(1);
  });
});
