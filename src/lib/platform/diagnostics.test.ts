import { describe, expect, it } from 'vitest';

import { issueEnvironment, webPlatformLabel } from './diagnostics.js';

const MAC_FIREFOX =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:142.0) Gecko/20100101 Firefox/142.0';
const ANDROID_CHROME =
  'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';

describe('webPlatformLabel', () => {
  it('reports the architecture when client hints provide one', () => {
    expect(webPlatformLabel(MAC_FIREFOX, 'arm 64-bit')).toBe('macOS (arm 64-bit)');
  });

  it('matches Android before Linux', () => {
    expect(webPlatformLabel(ANDROID_CHROME, undefined)).toBe('Android');
  });
});

describe('issueEnvironment', () => {
  it('names the OS, browser and Sable version', () => {
    const info = issueEnvironment('linux 6.9 (x86_64)').split('\n');
    expect(info[0]).toBe('- OS: linux 6.9 (x86_64)');
    expect(info[1]).toBe(`- Browser: ${navigator.userAgent}`);
    expect(info[2]).toMatch(/^- Sable: v/);
  });
});
