import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: process.env.SABLE_E2E_MATCH ?? [
    'timeline-stability.spec.ts',
    'timeline-anchoring.spec.ts',
    'timeline-unread.spec.ts',
    'timeline-notified.spec.ts',
    'timeline-gap.spec.ts',
    'timeline-keyboard.spec.ts',
    'timeline-escape.spec.ts',
  ],
  workers: 1,
  timeout: 60_000,
  use: { baseURL: 'http://127.0.0.1:4175', contextOptions: { reducedMotion: 'reduce' } },
  projects: [
    { name: 'warmup', testMatch: 'dev-server.warmup.ts', use: devices['Desktop Chrome'] },
    {
      name: 'chromium',
      dependencies: ['warmup'],
      grepInvert: /mobile/,
      use: devices['Desktop Chrome'],
    },
    {
      name: 'firefox',
      dependencies: ['warmup'],
      grepInvert: /mobile/,
      use: { ...devices['Desktop Firefox'], hasTouch: true },
    },
    {
      name: 'webkit',
      dependencies: ['warmup'],
      grepInvert: /mobile/,
      use: devices['Desktop Safari'],
    },
    {
      name: 'android',
      dependencies: ['warmup'],
      grep: /mobile|touch|the reveal/,
      use: devices['Pixel 7'],
    },
    {
      name: 'ios',
      dependencies: ['warmup'],
      grep: /mobile|touch|the reveal/,
      use: devices['iPhone 13'],
    },
  ],
  webServer: {
    cwd: '../..',
    command: 'pnpm exec vite dev --host 127.0.0.1 --port 4175 --strictPort',
    url: 'http://127.0.0.1:4175',
    // The inspector rides on Vite's client, so it also loads in the PDF worker and throws there.
    env: { SVELTE_INSPECTOR_OPTIONS: 'false' },
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
