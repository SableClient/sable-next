import { defineConfig, devices } from '@playwright/test';
import { withGuidepup } from '@guidepup/playwright';

const port = process.env.SABLE_PREVIEW_PORT ?? '4173';
const origin = `http://127.0.0.1:${port}`;

export default withGuidepup(
  defineConfig({
    testDir: '.',
    testMatch: 'orca.spec.ts',
    timeout: 90_000,
    forbidOnly: Boolean(process.env.CI),
    reporter: process.env.CI ? [['html', { open: 'never' }], ['list']] : 'list',
    use: { baseURL: origin, trace: 'retain-on-failure' },
    projects: [{ name: 'firefox', use: devices['Desktop Firefox'] }],
    webServer: {
      command: `pnpm exec vite preview --host 127.0.0.1 --port ${port} --strictPort`,
      cwd: '../..',
      url: origin,
      reuseExistingServer: !process.env.CI,
    },
  })
);
