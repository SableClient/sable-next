const FILE_EXTENSIONS = new Set([
  'c',
  'cc',
  'cpp',
  'css',
  'csv',
  'gif',
  'go',
  'h',
  'html',
  'java',
  'jpeg',
  'jpg',
  'js',
  'json',
  'kt',
  'md',
  'pdf',
  'php',
  'png',
  'py',
  'rb',
  'rs',
  'sh',
  'svg',
  'swift',
  'toml',
  'ts',
  'txt',
  'xml',
  'yaml',
  'yml',
  'zip',
]);

const DOMAIN_TEXT = /^(?:[\p{L}\p{M}\p{N}-]+\.)+(?:[\p{L}\p{M}]{2,}|xn--[a-z\d-]+)$/u;
const INVISIBLE = /[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;
const DOTS = /[\u3002\uff0e\uff61]/g;

function comparable(hostname: string): string {
  return hostname.trim().toLowerCase().replace(/\.$/, '');
}

export function normalizeTrustedDomain(input: string): string | null {
  const value = input.trim().toLowerCase();
  const wildcard = value.startsWith('*.');
  const bare = wildcard ? value.slice(2) : value;
  if (bare === '' || /[\s/*@:?#]/.test(bare)) return null;
  try {
    const hostname = comparable(new URL(`https://${bare}`).hostname);
    return wildcard ? `*.${hostname}` : hostname;
  } catch {
    return null;
  }
}

export function parseTrustedDomains(stored: string): string[] {
  return stored.split('\n').flatMap((line) => {
    const pattern = normalizeTrustedDomain(line);
    return pattern === null ? [] : [pattern];
  });
}

export function serializeTrustedDomains(domains: readonly string[]): string {
  return domains.join('\n');
}

/** `*.example.com` also covers the bare `example.com`. */
export function domainMatches(pattern: string, hostname: string): boolean {
  const host = comparable(hostname);
  if (!pattern.startsWith('*.')) return host === pattern;
  const base = pattern.slice(2);
  return host === base || host.endsWith(`.${base}`);
}

export function isTrustedHost(stored: string, hostname: string): boolean {
  return parseTrustedDomains(stored).some((pattern) => domainMatches(pattern, hostname));
}

export function trustDomain(stored: string, hostname: string): string {
  const pattern = normalizeTrustedDomain(hostname);
  const domains = parseTrustedDomains(stored);
  if (pattern === null || domains.includes(pattern)) return serializeTrustedDomains(domains);
  return serializeTrustedDomains([...domains, pattern]);
}

function withoutWww(hostname: string): string {
  return hostname.startsWith('www.') ? hostname.slice(4) : hostname;
}

function visibleHost(text: string): string | null {
  const value = text.replace(INVISIBLE, '').replace(DOTS, '.').trim();
  if (/\s/.test(value)) return null;
  const hasScheme = /^https?:\/\//i.test(value);
  const authority = value.replace(/^https?:\/\//i, '').split(/[/?#]/)[0] ?? '';
  const host = comparable(authority.replace(/:\d+$/, ''));
  if (!hasScheme) {
    const looksLikeSite =
      host.startsWith('www.') ||
      /[/?#]/.test(value) ||
      !FILE_EXTENSIONS.has(host.split('.').pop() ?? '');
    if (!looksLikeSite) return null;
  }
  if (!DOMAIN_TEXT.test(host)) return null;
  try {
    return comparable(new URL(`https://${host}`).hostname);
  } catch {
    return null;
  }
}

export function misleadingLinkText(text: string, href: string): string | null {
  const claimed = visibleHost(text);
  if (claimed === null) return null;
  let actual: string;
  try {
    actual = comparable(new URL(href).hostname);
  } catch {
    return null;
  }
  return withoutWww(claimed) === withoutWww(actual) ? null : claimed;
}
