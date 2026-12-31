import { fileURLToPath } from 'node:url';

import js from '@eslint/js';
import { defineConfig, includeIgnoreFile } from 'eslint/config';
import globals from 'globals';
import oxlint from 'eslint-plugin-oxlint';
import playwright from 'eslint-plugin-playwright';
import svelte from 'eslint-plugin-svelte';
import tseslint from 'typescript-eslint';

const PHOSPHOR_BARREL = {
  name: 'phosphor-svelte',
  allowTypeImports: true,
  message:
    "Import each icon from 'phosphor-svelte/lib/<Name>' so the bundle keeps only the icons it uses.",
};

const TOP_FEATURES = ['auth', 'direct', 'home', 'settings', 'sidebar'];
const PAGE_FEATURES = ['calendar', 'forum', 'inbox', 'search'];
const BASE_FEATURES = [
  'app-lock',
  'call',
  'composer',
  'emotes',
  'feedback',
  'notifications',
  'profile',
  'qr-login',
  'share',
  'widgets',
];

function forbidFeatures(features, above) {
  return [
    { files: '*', parent: '\\.\\.' },
    { files: '*/**/*', parent: '\\.\\./\\.\\.' },
  ].map(({ files, parent }) => ({
    files: features.map((feature) => `src/lib/features/${feature}/${files}.{ts,svelte}`),
    ignores: ['**/*.test.{ts,svelte}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [PHOSPHOR_BARREL],
          patterns: [
            {
              regex: `^(?:#lib/features|${parent})/(?:${above.join('|')})/`,
              message:
                'A feature must not import from a layer above it; move the module down instead.',
            },
          ],
        },
      ],
    },
  }));
}

export default defineConfig([
  includeIgnoreFile(fileURLToPath(new URL('.gitignore', import.meta.url))),
  js.configs.recommended,
  ...tseslint.configs.strict,
  svelte.configs.recommended,
  {
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
  },
  {
    // Vite transpiles syntax and never polyfills a built-in.
    files: ['src/**/*.{ts,svelte}'],
    ignores: ['src/**/*.test.ts'],
    rules: {
      'no-restricted-properties': [
        'error',
        { property: 'toSorted', message: 'Needs Chrome 110; use .slice().sort().' },
        { property: 'toReversed', message: 'Needs Chrome 110; use .slice().reverse().' },
        { property: 'toSpliced', message: 'Needs Chrome 110.' },
        { property: 'with', message: 'Needs Chrome 110; use .map() or a copy.' },
        { property: 'findLast', message: 'Needs Chrome 97; walk the array backwards.' },
        { property: 'findLastIndex', message: 'Needs Chrome 97; walk the array backwards.' },
        { object: 'Object', property: 'groupBy', message: 'Needs Chrome 117.' },
        { object: 'URL', property: 'canParse', message: 'Needs Chrome 120; try new URL().' },
        {
          property: 'sender_name',
          message: 'Use senderDisplayName() so a per-message profile name wins.',
        },
      ],
      'no-alert': 'error',
      'no-restricted-imports': ['error', { paths: [PHOSPHOR_BARREL] }],
      'no-restricted-globals': [
        'error',
        { name: 'structuredClone', message: 'Needs Chrome 98; use a JSON round trip.' },
      ],
    },
  },
  {
    files: ['src/**/*.{ts,svelte}'],
    ignores: ['src/**/*.test.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            ":function:not(:has(CallExpression[callee.name='isComposingKey'])) BinaryExpression[left.property.name='key'][right.value='Enter']",
          message:
            'Return early on isComposingKey(event), or the Enter that confirms an IME candidate runs this too.',
        },
      ],
    },
  },
  {
    files: ['src/lib/**/*.{ts,svelte}', 'src/{service-worker,transport,worker}/**/*.ts'],
    ignores: ['src/lib/features/**', 'src/**/*.test.ts', 'src/**/*.test.svelte'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [PHOSPHOR_BARREL],
          patterns: [
            {
              group: ['#lib/features/*', '**/features/*'],
              message:
                'Shared lib and workers must not import from a feature; move the module down instead.',
            },
          ],
        },
      ],
    },
  },
  forbidFeatures(PAGE_FEATURES, TOP_FEATURES),
  forbidFeatures(['room'], [...PAGE_FEATURES, ...TOP_FEATURES]),
  forbidFeatures(BASE_FEATURES, ['room', ...PAGE_FEATURES, ...TOP_FEATURES]),
  {
    files: ['**/*.svelte'],
    languageOptions: {
      parserOptions: {
        extraFileExtensions: ['.svelte'],
        parser: tseslint.parser,
        svelteConfig: { compilerOptions: { experimental: { async: true } } },
      },
    },
    rules: {
      'no-undef': 'off',
      'svelte/prefer-const': 'error',
      'svelte/valid-compile': ['error', { ignoreWarnings: false }],

      // `on()` hands back its own unsubscriber, so teardown cannot be forgotten.
      'svelte/no-add-event-listener': 'error',
      'svelte/button-has-type': 'error',
      'svelte/no-ignored-unsubscribe': 'error',
      'svelte/no-target-blank': 'error',
      // Nothing here may read `window`/`document` at module scope: `ssr` is off,
      // but the modules are still evaluated in node when prerendering the shell.
      'svelte/no-top-level-browser-globals': 'error',
      'svelte/prefer-derived-over-derived-by': 'error',
      'svelte/block-lang': ['error', { script: 'ts' }],
      'svelte/no-bind-value-on-checkable-inputs': 'error',
      'svelte/no-conflicting-module-names': 'error',
      'svelte/no-nested-style-tag': 'error',
      'svelte/require-event-prefix': 'error',
      'svelte/valid-style-parse': 'error',
    },
  },
  {
    files: ['**/*.svelte.ts'],
    languageOptions: {
      parser: tseslint.parser,
    },
  },
  {
    files: ['src/worker/**/*.{ts,js}'],
    languageOptions: {
      globals: {
        ...globals.sharedWorker,
        ...globals.worker,
      },
    },
  },
  {
    files: ['src/lib/platform/*-worklet.js'],
    languageOptions: { globals: { ...globals.audioWorklet } },
  },
  {
    files: ['src/service-worker/**/*.ts'],
    languageOptions: {
      globals: { ...globals.serviceworker },
    },
  },
  {
    files: ['tests/e2e/**/*.ts'],
    ignores: ['tests/e2e/fixtures/settle.ts'],
    rules: {
      'no-restricted-properties': [
        'error',
        {
          property: 'waitForTimeout',
          message: 'Wait on a condition, or name the window in fixtures/settle.ts.',
        },
      ],
    },
  },
  {
    files: ['tests/e2e/**/*.ts'],
    extends: [playwright.configs['flat/recommended']],
    rules: {
      // Specs branch on the project and engine on purpose.
      'playwright/no-conditional-in-test': 'off',
      'playwright/no-conditional-expect': 'off',
      // test.skip(condition, reason) is how engine and project gaps are declared.
      'playwright/no-skipped-test': ['warn', { allowConditional: true }],
      // Page-object and spec helpers that wrap expect().
      'playwright/expect-expect': [
        'warn',
        { assertFunctionNames: ['reorder'], assertFunctionPatterns: ['(^|\\.)expect[A-Z]'] },
      ],
    },
  },
  {
    // Provisioning hooks, not tests.
    files: ['tests/e2e/global.setup.ts', 'tests/e2e/global.teardown.ts'],
    rules: { 'playwright/expect-expect': 'off' },
  },
  {
    // The one place a fixed window is named on purpose.
    files: ['tests/e2e/fixtures/settle.ts'],
    rules: { 'playwright/no-wait-for-timeout': 'off' },
  },
  ...oxlint.buildFromOxlintConfigFile('./.oxlintrc.json'),
]);
