import { expect, type Locator, type Page } from '@playwright/test';

import en from '../../../src/locales/en.json' with { type: 'json' };
import { COLD_BOOT_TIMEOUT } from './AppShell';

export class AuthFlow {
  readonly heading: Locator;
  readonly homeserver: Locator;
  readonly redirectSignInButton: Locator;
  readonly username: Locator;
  readonly password: Locator;
  readonly moreMethodsButton: Locator;
  readonly passwordSignInButton: Locator;
  readonly setupCard: Locator;
  readonly previousStageButton: Locator;
  readonly nextStageButton: Locator;

  constructor(private readonly page: Page) {
    this.heading = page.getByRole('heading', { level: 1 });
    this.homeserver = page.getByLabel('Account provider', { exact: true });
    this.redirectSignInButton = page.getByRole('button', { name: /^Sign in with http/ });
    this.username = page.getByLabel('Username');
    this.password = page.getByRole('textbox', { name: 'Password' });
    this.moreMethodsButton = page.getByRole('button', { name: 'More ways to sign in' });
    this.passwordSignInButton = page.getByRole('button', { name: 'Sign in with password' });
    this.setupCard = page.locator('.auth-card.active');
    const stages = page.locator('.mobile-nav');
    this.previousStageButton = stages.getByRole('button', { name: en.common.back, exact: true });
    this.nextStageButton = stages.getByRole('button', { name: en.auth.next, exact: true });
  }

  async open(homeserver?: string): Promise<void> {
    const path = homeserver ? `/login?server=${encodeURIComponent(homeserver)}` : '/login';
    await this.page.goto(path);
  }

  async revealMoreMethods(): Promise<void> {
    await this.moreMethodsButton.click();
  }

  async revealPasswordLogin(): Promise<void> {
    await this.revealMoreMethods();
    await this.passwordSignInButton.click();
  }

  async finishSetup(landing: RegExp = /\/rooms$/): Promise<void> {
    for (let step = 0; step < 12; step += 1) {
      await expect(this.page).toHaveURL(
        (url) =>
          /\/setup\/[a-z]+$/.test(url.pathname) || landing.test(`${url.pathname}${url.search}`),
        {
          timeout: 30_000,
        }
      );
      const current = new URL(this.page.url());
      if (landing.test(`${current.pathname}${current.search}`)) return;
      const before = this.page.url();
      await expect(async () => {
        await (await this.nextSetupAction()).click({ timeout: 5_000 });
      }).toPass({ timeout: COLD_BOOT_TIMEOUT });
      await this.page
        .waitForURL((url) => url.href !== before, { timeout: 5_000 })
        .catch(() => undefined);
    }
    await expect(this.page).toHaveURL(landing);
  }

  private async nextSetupAction(): Promise<Locator> {
    const candidates = [
      this.setupCard.getByRole('button', { name: en.setup.skipAnyway, exact: true }),
      this.page
        .locator('.setup-actions')
        .getByRole('button', { name: en.auth.skipForNow, exact: true }),
      this.setupCard
        .getByRole('button', {
          name: new RegExp(
            `^(${[en.setup.doneAction, en.settings.telemetryBannerDecline].join('|')})$`
          ),
        })
        .first(),
      this.setupCard.getByRole('button', { name: en.auth.continue, exact: true }).first(),
    ];
    for (const candidate of candidates) {
      if (await candidate.isVisible()) return candidate;
    }
    throw new Error('no setup action is on screen');
  }

  async signInWithPassword(username: string, password: string): Promise<void> {
    await this.username.fill(username);
    await this.password.fill(password);
    await this.passwordSignInButton.click();
  }
}
