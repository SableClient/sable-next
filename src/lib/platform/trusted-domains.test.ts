import { expect, test } from 'vitest';

import {
  domainMatches,
  isTrustedHost,
  misleadingLinkText,
  normalizeTrustedDomain,
  trustDomain,
} from './trusted-domains';

test('a wildcard covers every depth of subdomain', () => {
  expect(domainMatches('*.example.com', 'a.example.com')).toBe(true);
  expect(domainMatches('*.example.com', 'a.b.example.com')).toBe(true);
});

test('a wildcard covers the bare domain but not a lookalike', () => {
  expect(domainMatches('*.example.com', 'example.com')).toBe(true);
  expect(domainMatches('*.example.com', 'evilexample.com')).toBe(false);
  expect(domainMatches('*.example.com', 'example.com.evil.org')).toBe(false);
});

test('an exact pattern leaves subdomains alone', () => {
  expect(domainMatches('example.com', 'example.com')).toBe(true);
  expect(domainMatches('example.com', 'a.example.com')).toBe(false);
});

test('patterns compare in punycode, case-insensitively', () => {
  expect(normalizeTrustedDomain('Bücher.example')).toBe('xn--bcher-kva.example');
  expect(isTrustedHost('*.Bücher.example', new URL('https://a.bücher.example/').hostname)).toBe(
    true
  );
});

test.each(['', ' ', 'https://example.com', 'exa mple.com', 'example.com/path', '*', 'a@b.com'])(
  'rejects %j as a pattern',
  (input) => {
    expect(normalizeTrustedDomain(input)).toBeNull();
  }
);

test('trusting a domain twice keeps one entry', () => {
  const once = trustDomain('', 'Example.com');
  expect(trustDomain(once, 'example.com')).toBe('example.com');
});

test.each([
  ['https://paypal.com/login', 'https://evil.example/', 'paypal.com'],
  ['www.paypal.com', 'https://evil.example/', 'www.paypal.com'],
  ['paypal.com', 'https://evil.example/', 'paypal.com'],
  ['example.org/docs', 'https://evil.example/', 'example.org'],
  ['paypal.com.', 'https://evil.example/', 'paypal.com'],
  ['pay\u200bpal.com', 'https://evil.example/', 'paypal.com'],
  ['\u2060https://paypal.com', 'https://evil.example/', 'paypal.com'],
  ['pay\u00adpal.com', 'https://evil.example/', 'paypal.com'],
  ['paypal\u3002com', 'https://evil.example/', 'paypal.com'],
  ['xn--e1afmkfd.xn--p1ai', 'https://evil.example/', 'xn--e1afmkfd.xn--p1ai'],
])('flags %s pointing at %s', (text, href, claimed) => {
  expect(misleadingLinkText(text, href)).toBe(claimed);
});

test.each([
  ['https://example.com/a', 'https://example.com/b'],
  ['example.com', 'https://www.example.com/'],
  ['README.md', 'https://github.com/x/y'],
  ['click here', 'https://example.com/'],
  ['see https://example.com now', 'https://other.example/'],
])('accepts %s pointing at %s', (text, href) => {
  expect(misleadingLinkText(text, href)).toBeNull();
});
