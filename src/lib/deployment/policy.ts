import type { RuntimeConfig } from '#lib/config/runtime-config.js';

import { deviceLabel } from '#lib/platform/diagnostics.js';
import { isNightlyBuild } from '#lib/platform/build-channel.js';

import { appName } from './brand.js';
import { deployment } from './configuration.svelte.js';

export function ssoRedirect(
  config: RuntimeConfig = deployment()
): 'immediate' | 'loginPage' | null {
  return config.auth.ssoRedirect;
}

export function registrationEnabled(config: RuntimeConfig = deployment()): boolean {
  return !config.auth.disableRegistration;
}

export function logoutRedirectUrl(config: RuntimeConfig = deployment()): string | null {
  return config.auth.logoutRedirectUrl;
}

/** The homeserver's auth service adds the device itself, as "<client> on <device>". */
export function oauthClientName(config: RuntimeConfig = deployment()): string {
  const name = config.auth.deviceDisplayName ?? appName(config);
  return `${name}${isNightlyBuild() ? ' (Nightly)' : ''}`;
}

export async function deviceDisplayName(config: RuntimeConfig = deployment()): Promise<string> {
  return `${oauthClientName(config)} on ${await deviceLabel()}`;
}
