import { on } from 'svelte/events';
import {
  callbackChannelName,
  createRedirectUri,
  redirectLoginType,
  nativeRedirectUri,
} from '#lib/auth/redirect.js';
import type { AuthIntent, LoginFlowsView, RegistrationResultView } from '#src/generated/protocol';
import type { CoreClient } from '#lib/core/client.svelte.js';
import { t } from '#lib/i18n.js';
import { deliversDeepLinks } from '#lib/platform/deep-links.js';
import {
  closeAuthLoopback,
  openExternalAuthUrl,
  openExternalAuthWindow,
  isDesktopAuthClient,
  openSystemAuthUrl,
  startAuthLoopback,
  startInAppAuthSession,
  type ExternalAuthWindow,
} from '#lib/platform/external-auth.js';
import { SvelteSet, SvelteURL } from 'svelte/reactivity';
import {
  authenticationError,
  logAuthenticationFailure,
  registrationError,
} from '#lib/features/auth/registration/registration-errors.js';

type RedirectType = 'oidc' | 'sso';
type RedirectIntent = AuthIntent;
type FallbackResult = Extract<RegistrationResultView, { state: 'fallback' }>;

interface RedirectControllerOptions {
  core: CoreClient;
  getHomeserver: () => string;
  getReauthAccountId?: () => string | undefined;
  getValidationError: () => string | null;
  validateHomeserver: () => Promise<LoginFlowsView | null>;
  onMarkLoggedIn: () => void;
  onMarkOnboardingPending: (userId: string) => void;
  onNavigateLoginVerification: () => Promise<void>;
  onNavigateRegistrationRecovery: () => Promise<void>;
}

function reserveRedirectPopup(
  intent: RedirectIntent,
  homeserver: string
): ExternalAuthWindow | null {
  const browser = openExternalAuthWindow(`sable-${intent}-${crypto.randomUUID()}`);
  const popup = browser?.window;
  if (!popup) return browser;

  const message = t('auth.redirectingTo', { name: homeserver });
  popup.document.title = message;
  popup.document.documentElement.style.colorScheme = 'light dark';
  const paragraph = popup.document.createElement('p');
  paragraph.textContent = message;
  paragraph.style.cssText =
    'margin:0;min-height:100vh;display:grid;place-items:center;padding:2rem;text-align:center;font:1rem/1.5 system-ui,sans-serif';
  popup.document.body.append(paragraph);
  return browser;
}

export class RedirectController {
  pendingIntent = $state<RedirectIntent>('register');
  isLaunching = $state(false);
  isCompleting = $state(false);
  pendingOnboardingTransition = $state(false);
  loginError = $state<string | null>(null);
  registrationError = $state<string | null>(null);
  isCallbackWindow = $state(false);
  systemBrowserUrl = $state<string | null>(null);
  isOpeningSystemBrowser = $state(false);

  private popup: ExternalAuthWindow | null = null;
  private fallbackPopup: Window | null = null;
  private removeFallbackListener: (() => void) | null = null;
  private readonly authChannels = new SvelteSet<BroadcastChannel>();

  constructor(private readonly options: RedirectControllerOptions) {}

  async launch(
    type: RedirectType,
    id?: string,
    intent: RedirectIntent = 'register'
  ): Promise<void> {
    if (this.isLaunching || this.isOpeningSystemBrowser) return;
    this.systemBrowserUrl = null;
    this.loginError = null;
    this.registrationError = null;
    this.pendingIntent = intent;
    this.isLaunching = true;
    if (isDesktopAuthClient()) {
      try {
        await this.launchInSystemBrowser(type, id, intent);
      } catch (value) {
        this.systemBrowserUrl = null;
        void closeAuthLoopback();
        logAuthenticationFailure(`${type}_${intent}_start`, value);
        this.setError(intent, value);
      } finally {
        this.isLaunching = false;
      }
      return;
    }
    const closingPrevious = this.popup?.close();
    for (const channel of this.authChannels) channel.close();
    this.authChannels.clear();
    const reservedPopup = reserveRedirectPopup(intent, this.options.getHomeserver().trim());
    if (!reservedPopup) {
      this.setError(intent, t('auth.allowPopups'));
      this.isLaunching = false;
      return;
    }

    this.popup = reservedPopup;
    let navigationStarted = false;
    try {
      if (closingPrevious) await closingPrevious;
      const flows = await this.options.validateHomeserver();
      if (!flows) {
        this.setError(intent, this.options.getValidationError() ?? t('errors.homeserverNotFound'));
        return;
      }
      const callbackUri = this.redirectUri(type);
      const authorizationUrl = await this.startLogin(type, id, intent, callbackUri);
      if (deliversDeepLinks()) {
        const callbackUrl = await startInAppAuthSession(authorizationUrl, callbackUri);
        if (callbackUrl === null) {
          navigationStarted = true;
          await reservedPopup.navigate(authorizationUrl, callbackUri);
        } else await this.complete(callbackUrl);
      } else {
        const popup = reservedPopup.window;
        if (!popup) return;
        const channel = new BroadcastChannel(
          callbackChannelName(type === 'oidc' ? authorizationUrl : callbackUri, popup.name)
        );
        this.authChannels.add(channel);
        channel.onmessage = (event: MessageEvent<unknown>) => {
          if (typeof event.data !== 'string' || !redirectLoginType(event.data)) return;
          void this.complete(event.data);
          channel.close();
          this.authChannels.delete(channel);
        };
        navigationStarted = true;
        await reservedPopup.navigate(authorizationUrl, callbackUri);
      }
    } catch (value) {
      navigationStarted = false;
      logAuthenticationFailure(`${type}_${intent}_start`, value);
      this.setError(intent, value);
    } finally {
      if (!navigationStarted) {
        void reservedPopup.close();
        this.popup = null;
      }
      this.isLaunching = false;
    }
  }

  private async launchInSystemBrowser(
    type: RedirectType,
    id: string | undefined,
    intent: RedirectIntent
  ): Promise<void> {
    const flows = await this.options.validateHomeserver();
    if (!flows) {
      this.setError(intent, this.options.getValidationError() ?? t('errors.homeserverNotFound'));
      return;
    }
    const callbackUri = createRedirectUri(type, await startAuthLoopback(), crypto.randomUUID());
    const authorizationUrl = await this.startLogin(type, id, intent, callbackUri);
    this.systemBrowserUrl = authorizationUrl;
    await openSystemAuthUrl(authorizationUrl);
  }

  private startLogin(
    type: RedirectType,
    id: string | undefined,
    intent: RedirectIntent,
    callbackUri: string
  ): Promise<string> {
    const homeserver = this.options.getHomeserver().trim();
    const reauthAccountId = intent === 'login' ? this.options.getReauthAccountId?.() : undefined;
    return type === 'oidc'
      ? this.options.core.auth.startOidcLogin(homeserver, callbackUri, intent, reauthAccountId)
      : this.options.core.auth.startSsoLogin(homeserver, callbackUri, id, intent, reauthAccountId);
  }

  async complete(callbackUrl: string): Promise<void> {
    if (this.isCompleting) return;
    const type = redirectLoginType(callbackUrl);
    if (!type) return;
    this.systemBrowserUrl = null;
    void this.popup?.close();
    this.popup = null;
    this.isCompleting = true;
    this.pendingOnboardingTransition = this.pendingIntent === 'register';
    this.loginError = null;
    this.registrationError = null;
    try {
      if (type === 'oidc') await this.options.core.auth.completeOidcLogin(callbackUrl);
      else await this.options.core.auth.completeSsoLogin(callbackUrl);

      if (this.pendingIntent === 'login') {
        this.options.onMarkLoggedIn();
        await this.options.onNavigateLoginVerification();
      } else {
        const userId = this.options.core.session?.user_id;
        if (userId) this.options.onMarkOnboardingPending(userId);
        await this.options.onNavigateRegistrationRecovery();
      }
    } catch (value) {
      logAuthenticationFailure(`${type}_${this.pendingIntent}_complete`, value);
      this.setError(this.pendingIntent, value);
    } finally {
      this.pendingOnboardingTransition = false;
      this.isCompleting = false;
    }
  }

  openFallback(fallback: FallbackResult, onComplete: () => void): void {
    this.removeFallbackListener?.();
    let expectedOrigin: string;
    try {
      expectedOrigin = new SvelteURL(fallback.fallback_url).origin;
    } catch (value) {
      this.registrationError = registrationError(value);
      return;
    }
    this.fallbackPopup = deliversDeepLinks()
      ? null
      : window.open(
          fallback.fallback_url,
          `sable-register-stage-${crypto.randomUUID()}`,
          'popup,width=520,height=720'
        );
    if (deliversDeepLinks()) {
      void openExternalAuthUrl(fallback.fallback_url).catch((value: unknown) => {
        this.registrationError = registrationError(value);
      });
      return;
    }
    if (!this.fallbackPopup) {
      this.registrationError = t('auth.allowPopups');
      return;
    }

    const popup = this.fallbackPopup;
    const listener = (event: MessageEvent<unknown>) => {
      if (event.origin !== expectedOrigin || event.source !== popup || event.data !== 'authDone')
        return;
      this.removeFallbackListener?.();
      this.removeFallbackListener = null;
      popup.close();
      this.fallbackPopup = null;
      onComplete();
    };
    this.removeFallbackListener = on(window, 'message', listener);
  }

  async openInBrowser(): Promise<void> {
    const url = this.systemBrowserUrl;
    if (!url || this.isOpeningSystemBrowser || this.isCompleting) return;
    this.isOpeningSystemBrowser = true;
    try {
      await openSystemAuthUrl(url);
    } catch (value) {
      logAuthenticationFailure('system_browser_open', value);
      this.setError(this.pendingIntent, value);
    } finally {
      this.isOpeningSystemBrowser = false;
    }
  }

  markCallbackWindow(): void {
    this.isCallbackWindow = true;
  }

  cleanup(): void {
    if (isDesktopAuthClient()) void closeAuthLoopback();
    this.systemBrowserUrl = null;
    for (const channel of this.authChannels) channel.close();
    this.authChannels.clear();
    void this.popup?.close();
    this.popup = null;
    this.fallbackPopup?.close();
    this.fallbackPopup = null;
    this.removeFallbackListener?.();
    this.removeFallbackListener = null;
  }

  qrRedirectUri(): string {
    return this.redirectUri('oidc');
  }

  private redirectUri(type: RedirectType): string {
    const baseUrl = deliversDeepLinks()
      ? nativeRedirectUri(type)
      : new SvelteURL(window.location.pathname, window.location.origin).toString();
    return createRedirectUri(type, baseUrl, crypto.randomUUID());
  }

  private setError(intent: RedirectIntent, value: unknown): void {
    if (typeof value === 'string') {
      if (intent === 'register') this.registrationError = value;
      else this.loginError = value;
      return;
    }
    if (intent === 'register') this.registrationError = registrationError(value);
    else this.loginError = authenticationError(value);
  }
}
