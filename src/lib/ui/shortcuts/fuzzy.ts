import uFuzzy from '@leeoniya/ufuzzy';

const matcher = new uFuzzy({
  unicode: true,
  interSplit: "[^\\p{L}\\d']+",
  intraSplit: '\\p{Ll}\\p{Lu}',
  intraBound: '\\p{L}\\d|\\d\\p{L}|\\p{Ll}\\p{Lu}',
  intraChars: "[\\p{L}\\d']",
  intraContr: "'\\p{L}{1,2}\\b",
  intraIns: Infinity,
});

const CONFUSABLES = new Map<string, string>(
  Object.entries({
    авекмнорстухіјѕһԁԛԝӏ: 'abekmhopctyxijshdqwl',
    αβεζηικμνορτυχ: 'abezhikmnoptyx',
  }).flatMap(([from, to]) =>
    from.split('').map((char, index): [string, string] => [char, to[index]])
  )
);

function latinLookAlike(char: string): string {
  const lower = char.toLowerCase();
  const mapped = CONFUSABLES.get(lower);
  if (mapped === undefined) return char;
  return char === lower ? mapped : mapped.toUpperCase();
}

interface Folded {
  text: string;
  origin: number[];
}

function fold(text: string): Folded {
  let folded = '';
  const origin: number[] = [];
  let at = 0;
  for (const char of text) {
    for (const unit of char.normalize('NFKC')) {
      const mapped = latinLookAlike(unit);
      folded += mapped;
      for (let i = 0; i < mapped.length; i += 1) origin.push(at);
    }
    at += char.length;
  }
  origin.push(at);
  return { text: uFuzzy.latinize(folded), origin };
}

function search(
  haystack: string[],
  query: string
): { idx: number; ranges: number[]; origin: number[] }[] {
  const folds = haystack.map(fold);
  const result = matcher.search(
    folds.map(({ text }) => text),
    fold(query).text
  );
  if (result[1] === null) return [];
  const [, info, order] = result;
  return order.map((rank) => ({
    idx: info.idx[rank],
    ranges: info.ranges[rank],
    origin: folds[info.idx[rank]].origin,
  }));
}

export function fuzzyFilter<T>(
  items: readonly T[],
  query: string,
  text: (item: T) => string,
  limit: number
): T[] {
  const trimmed = query.trim();
  if (trimmed === '') return items.slice(0, limit);

  return search(items.map(text), trimmed)
    .slice(0, limit)
    .map(({ idx }) => items[idx]);
}

export function fuzzyMatchParts(text: string, query: string): { text: string; match: boolean }[] {
  const hit = query.trim() === '' ? undefined : search([text], query.trim()).at(0);
  if (hit === undefined) return [{ text, match: false }];

  const parts: { text: string; match: boolean }[] = [];
  let at = 0;
  for (let index = 0; index < hit.ranges.length; index += 2) {
    const start = hit.origin[hit.ranges[index]];
    const end = hit.origin[hit.ranges[index + 1]];
    if (start > at) parts.push({ text: text.slice(at, start), match: false });
    parts.push({ text: text.slice(start, end), match: true });
    at = end;
  }
  if (at < text.length) parts.push({ text: text.slice(at), match: false });
  return parts;
}
