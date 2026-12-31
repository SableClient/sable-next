import type {
  AuthIntent,
  LoginFlowsView,
  LoginIdentifier,
  RegistrationFlowsView,
  RegistrationResultView,
  Rpc,
} from '#src/generated/protocol';
import { loginConfiguration, prepareLoginConfiguration } from '#lib/deployment/deployment.js';
import { deviceDisplayName, oauthClientName } from '#lib/deployment/policy.js';
import { browserGatesCoreNetwork, LocalNetworkBlockedError } from '#lib/platform/local-network.js';
import { readText, removeLocalValue, writeText } from '#lib/platform/local-json.js';

import { CoreError } from '../../transport';
import { grantLocalNetworkAccess, homeserverUrl } from './homeserver.js';

type WellKnownResponse = { 'm.homeserver'?: { base_url?: unknown } };

const SSO_SERVER_KEY = 'sable.sso-config-server';

async function discoverBaseUrl(origin: URL): Promise<string | null> {
  try {
    const response = await fetch(new URL('/.well-known/matrix/client', origin), { mode: 'cors' });
    if (!response.ok) return null;
    const body = (await response.json()) as WellKnownResponse;
    const baseUrl = body['m.homeserver']?.base_url;
    if (typeof baseUrl !== 'string') return null;
    return new URL(baseUrl).toString();
  } catch (error) {
    console.warn('[sable auth] page homeserver discovery failed; using entered server', {
      error: error instanceof Error ? error.name : 'unknown',
    });
    return null;
  }
}

async function blameLocalNetwork(error: unknown, homeserver: string): Promise<never> {
  if (
    browserGatesCoreNetwork() &&
    error instanceof CoreError &&
    error.detail.code === 'unavailable' &&
    (await grantLocalNetworkAccess(homeserver))
  ) {
    throw new LocalNetworkBlockedError(homeserverUrl(homeserver).hostname);
  }
  throw error;
}

interface SignInHost {
  rpc(): Rpc;
  authenticate<T>(
    attempt: (rpc: Rpc) => Promise<T>,
    signedInUser: (result: T) => string | null
  ): Promise<T>;
  finish(userId: string): Promise<void>;
}

export class SignIn {
  readonly #resolvedHomeservers = new Map<string, string>();

  constructor(private readonly host: SignInHost) {}

  async login(
    homeserver: string,
    identifier: LoginIdentifier,
    password: string,
    reauthAccountId?: string
  ): Promise<void> {
    await this.host.authenticate(
      async (rpc) => {
        const resolved = await this.#resolve(homeserver);
        return rpc.auth
          .login({
            reauth_account_id: reauthAccountId ?? null,
            homeserver: resolved,
            identifier,
            password,
            device_display_name: await deviceDisplayName(
              await prepareLoginConfiguration(homeserver)
            ),
          })
          .catch((error: unknown) => blameLocalNetwork(error, resolved));
      },
      (userId) => userId
    );
  }

  async loginFlows(homeserver: string): Promise<LoginFlowsView> {
    const rpc = this.host.rpc();
    const [resolved] = await Promise.all([
      this.#resolve(homeserver),
      prepareLoginConfiguration(homeserver),
    ]);
    return rpc.auth
      .loginFlows({ homeserver: resolved })
      .catch((error: unknown) => blameLocalNetwork(error, resolved));
  }

  async registrationFlows(homeserver: string): Promise<RegistrationFlowsView> {
    const rpc = this.host.rpc();
    await prepareLoginConfiguration(homeserver);
    return rpc.auth.registrationFlows({ homeserver: await this.#resolve(homeserver) });
  }

  async requestPasswordResetEmail(
    homeserver: string,
    email: string,
    clientSecret: string | null,
    sendAttempt: number
  ): Promise<{ clientSecret: string; sid: string }> {
    const rpc = this.host.rpc();
    const response = await rpc.auth.requestPasswordResetEmail({
      homeserver: await this.#resolve(homeserver),
      email,
      client_secret: clientSecret,
      send_attempt: sendAttempt,
    });
    return { clientSecret: response.client_secret, sid: response.sid };
  }

  async resetPassword(
    homeserver: string,
    clientSecret: string,
    sid: string,
    newPassword: string,
    logoutDevices: boolean
  ): Promise<void> {
    const rpc = this.host.rpc();
    await rpc.auth.resetPassword({
      homeserver: await this.#resolve(homeserver),
      client_secret: clientSecret,
      sid,
      new_password: newPassword,
      logout_devices: logoutDevices,
    });
  }

  register(
    homeserver: string,
    username: string,
    password: string,
    registrationEmail: string | null = null,
    registrationToken: string | null = null
  ): Promise<RegistrationResultView> {
    return this.host.authenticate(
      async (rpc) =>
        rpc.auth.register({
          homeserver: await this.#resolve(homeserver),
          username,
          password,
          registration_email: registrationEmail,
          registration_token: registrationToken,
          device_display_name: await deviceDisplayName(await prepareLoginConfiguration(homeserver)),
        }),
      (result) => (result.state === 'complete' ? result.user_id : null)
    );
  }

  async continueRegistration(): Promise<RegistrationResultView> {
    const result = await this.host.rpc().auth.continueRegistration();
    if (result.state === 'complete') await this.host.finish(result.user_id);
    return result;
  }

  async startOidcLogin(
    homeserver: string,
    redirectUri: string,
    intent: AuthIntent = 'login',
    reauthAccountId?: string
  ): Promise<string> {
    const rpc = this.host.rpc();
    return rpc.auth.startOidcLogin({
      reauth_account_id: reauthAccountId ?? null,
      homeserver: await this.#resolve(homeserver),
      redirect_uri: redirectUri,
      intent,
      device_display_name: oauthClientName(await prepareLoginConfiguration(homeserver)),
    });
  }

  async completeOidcLogin(callbackUrl: string): Promise<void> {
    await this.host.authenticate(
      (rpc) => rpc.auth.completeOidcLogin({ callback_url: callbackUrl }),
      (userId) => userId
    );
  }

  async startSsoLogin(
    homeserver: string,
    redirectUri: string,
    idpId?: string,
    intent: AuthIntent = 'login',
    reauthAccountId?: string
  ): Promise<string> {
    const rpc = this.host.rpc();
    const resolved = await this.#resolve(homeserver);
    await prepareLoginConfiguration(homeserver);
    writeText(SSO_SERVER_KEY, homeserver);
    return rpc.auth.startSsoLogin({
      reauth_account_id: reauthAccountId ?? null,
      homeserver: resolved,
      redirect_uri: redirectUri,
      idp_id: idpId ?? null,
      intent,
    });
  }

  async completeSsoLogin(callbackUrl: string): Promise<void> {
    await this.host.authenticate(
      async (rpc) => {
        const server = readText(SSO_SERVER_KEY);
        const config = server ? await prepareLoginConfiguration(server) : loginConfiguration();
        return rpc.auth.completeSsoLogin({
          callback_url: callbackUrl,
          device_display_name: await deviceDisplayName(config),
        });
      },
      (userId) => userId
    );
    removeLocalValue(SSO_SERVER_KEY);
  }

  async startQrLogin(
    homeserver: string | null,
    redirectUri: string,
    scanned: string | null
  ): Promise<void> {
    const rpc = this.host.rpc();
    await rpc.auth.startQrLogin({
      homeserver: homeserver === null ? null : await this.#resolve(homeserver),
      redirect_uri: redirectUri,
      scanned,
    });
  }

  finishQrLogin(userId: string): Promise<void> {
    return this.host.finish(userId);
  }

  async #resolve(homeserver: string): Promise<string> {
    const known = this.#resolvedHomeservers.get(homeserver);
    if (known) return known;

    let origin: URL;
    try {
      origin = homeserverUrl(homeserver);
    } catch {
      return homeserver;
    }

    if (origin.hostname.toLowerCase().endsWith('.onion')) return homeserver;

    const resolved = await discoverBaseUrl(origin);
    await grantLocalNetworkAccess(resolved ?? origin.toString());
    if (resolved === null) return homeserver;

    this.#resolvedHomeservers.set(homeserver, resolved);
    return resolved;
  }
}
