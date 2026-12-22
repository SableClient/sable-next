import { defineConfig, devices } from '@playwright/test';

const port = process.env.SABLE_PREVIEW_PORT ?? '4173';
const origin = `http://127.0.0.1:${port}`;
const dragListOrigin = 'http://127.0.0.1:4186';
const TIMELINE_SUITE_SPECS =
  /(?:^|\/)timeline-(?:stability|anchoring|unread|notified|gap|keyboard|escape)\.spec\.ts$/;
const SCRIPTED_TIMELINE_SPECS = /(?:^|\/)(?:timeline-lifecycle|thread-links)\.spec\.ts$/;

const build = process.env.SABLE_E2E_PREBUILT
  ? ''
  : 'SABLE_WASM_OUTPUT=src/generated/wasm-e2e pnpm run build && ';

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  // One preview server and one homeserver back the whole suite, so uncapped
  // workers starve each other into timeouts.
  workers: 4,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  timeout: 60_000,
  reporter: process.env.CI ? [['html', { open: 'never' }], ['list']] : 'list',
  use: {
    baseURL: origin,
    trace: 'retain-on-failure',
    // A click must not land mid-transition.
    contextOptions: { reducedMotion: 'reduce' },
  },
  projects: [
    {
      name: 'setup',
      testMatch: /global\.setup\.ts/,
      teardown: 'teardown',
      retries: 0,
      timeout: 300_000,
    },
    { name: 'teardown', testMatch: /global\.teardown\.ts/ },
    {
      name: 'chromium',
      dependencies: ['setup'],
      testIgnore: [
        /(?:global\.(?:setup|teardown)|drag-list\.spec|orca\.spec|ws-server\.spec|\.test)\.ts/,
        TIMELINE_SUITE_SPECS,
      ],
      use: devices['Desktop Chrome'],
    },
    {
      // Sable ships an iOS app, whose Tauri webview is WebKit. Keep this
      // deliberately small so it catches compatibility regressions cheaply.
      name: 'webkit',
      dependencies: ['setup'],
      testMatch:
        /(?:^|\/)(?:a11y-auth|app-shell|login|navigation|window-activity|thread-links|last-room|csp|reaction-history)\.spec\.ts$/,
      use: devices['Desktop Safari'],
    },
    {
      name: 'drag-list',
      dependencies: ['setup'],
      testMatch: 'drag-list.spec.ts',
      use: { ...devices['Desktop Chrome'], baseURL: dragListOrigin },
    },
    {
      name: 'ios',
      dependencies: ['setup'],
      testMatch: SCRIPTED_TIMELINE_SPECS,
      use: devices['iPhone 13'],
    },
  ],
  webServer: [
    {
      command: `${build}pnpm exec vite preview --host 127.0.0.1 --port ${port} --strictPort`,
      url: origin,
      reuseExistingServer: !process.env.CI,
      timeout: 600_000,
      gracefulShutdown: {
        signal: 'SIGTERM',
        timeout: 5_000,
      },
    },
    {
      command:
        'SABLE_WASM_OUTPUT=src/generated/wasm pnpm exec vite dev --host 127.0.0.1 --port 4186 --strictPort',
      url: dragListOrigin,
      reuseExistingServer: !process.env.CI,
      timeout: 600_000,
    },
  ],
});
