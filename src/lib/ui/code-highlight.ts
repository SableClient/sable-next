/**
 * Grammar wasm loads from `codeHighlight.grammarsUrl` on first use; unknown or unreachable languages fall back to plain text.
 */
// Bundled: base carries the light/dark switch and themes are ~2 KB.
import '@arborium/arborium/themes/base.css';
import '@arborium/arborium/themes/github-light.css';
import '@arborium/arborium/themes/dracula.css';
import hostWasm from '@arborium/arborium/arborium_host_bg.wasm?url';

import { runtimeConfig } from '#lib/config/runtime-config.js';

type ArboriumModule = typeof import('@arborium/arborium');

/** Aliases senders write that arborium does not know under that name. */
const LANGUAGE_ALIASES: Record<string, string> = {
  jsx: 'tsx',
  markup: 'html',
};

let modulePromise: Promise<ArboriumModule | null> | null = null;

async function loadArborium(): Promise<ArboriumModule | null> {
  modulePromise ??= Promise.all([import('@arborium/arborium'), runtimeConfig()])
    .then(([arborium, config]) => {
      const cdn = config.codeHighlight.grammarsUrl;
      if (cdn === null) return null;
      arborium.setConfig({
        cdn,
        resolveHostJs: () => import('@arborium/arborium/arborium_host.js'),
        resolveHostWasm: () => fetch(hostWasm),
      });
      return arborium;
    })
    .catch((error: unknown) => {
      console.debug('[sable code] highlighter unavailable', error);
      return null;
    });
  return modulePromise;
}

/** `null` means the caller keeps the plain text it already has. */
export async function highlightCode(code: string, language: string | null): Promise<string | null> {
  const arborium = await loadArborium();
  if (!arborium) return null;

  try {
    const requested =
      language === null
        ? arborium.detectLanguage(code)
        : (LANGUAGE_ALIASES[language.toLowerCase()] ?? language);
    if (!requested) return null;
    const resolved = arborium.normalizeLanguage(requested);
    if (!(await arborium.isLanguageAvailable(resolved))) return null;
    const html = await arborium.highlight(resolved, code);
    // A grammar that matched nothing returns the source escaped and unwrapped.
    return html.includes('<') ? html : null;
  } catch (error) {
    console.debug('[sable code] highlight failed', language, error);
    return null;
  }
}
