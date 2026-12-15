import { readFileSync } from 'node:fs';
import { afterEach, expect, test, vi } from 'vitest';

import { pluginVersion, type ArboriumConfig } from '@arborium/arborium';

import { EMPTY_RUNTIME_CONFIG } from '#lib/config/runtime-config.js';

test('desktop CSP permits the default grammar modules', () => {
  const config = JSON.parse(
    readFileSync(new URL('../../../src-tauri/tauri.conf.json', import.meta.url), 'utf8')
  ) as { app: { security: { csp: { 'script-src': string } } } };
  const sources: string[] = config.app.security.csp['script-src'].split(/\s+/);
  const url = new URL(
    `${String(EMPTY_RUNTIME_CONFIG.codeHighlight.grammarsUrl)}/@arborium/rust@${pluginVersion}/grammar.js`
  );
  expect(
    sources.some((source) => {
      if (!source.startsWith('https://')) return false;
      const allowed = new URL(source);
      return allowed.origin === url.origin && url.pathname.startsWith(allowed.pathname);
    }),
    `CSP blocks ${url}`
  ).toBe(true);
  expect(sources).not.toContain('https:');
  expect(sources).not.toContain('https://cdn.jsdelivr.net');
});

async function loadHighlighter(grammarsUrl: string | null) {
  vi.resetModules();
  const setConfig = vi.fn();
  const isLanguageAvailable = vi.fn(() => Promise.resolve(false));
  vi.doMock('@arborium/arborium', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@arborium/arborium')>()),
    setConfig,
    isLanguageAvailable,
  }));
  vi.doMock('#lib/config/runtime-config.js', () => ({
    runtimeConfig: () => Promise.resolve({ codeHighlight: { grammarsUrl } }),
  }));
  const { highlightCode } = await import('./code-highlight');
  return { highlightCode, setConfig, isLanguageAvailable };
}

afterEach(() => {
  vi.doUnmock('@arborium/arborium');
  vi.doUnmock('#lib/config/runtime-config.js');
});

test('grammars load from the configured mirror and the host module ships with the app', async () => {
  const { highlightCode, setConfig } = await loadHighlighter('https://mirror.example/npm');

  await highlightCode('fn main() {}', 'rust');

  const [config] = setConfig.mock.calls[0] as [ArboriumConfig];
  expect(config.cdn).toBe('https://mirror.example/npm');
  expect(await config.resolveHostJs?.({ baseUrl: '', path: '' })).toBe(
    await import('@arborium/arborium/arborium_host.js')
  );
});

test('a deployment that turns grammars off gets plain text without loading anything', async () => {
  const { highlightCode, setConfig, isLanguageAvailable } = await loadHighlighter(null);

  expect(await highlightCode('fn main() {}', 'rust')).toBeNull();
  expect(setConfig).not.toHaveBeenCalled();
  expect(isLanguageAvailable).not.toHaveBeenCalled();
});
