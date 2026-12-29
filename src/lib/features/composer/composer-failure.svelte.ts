import { i18n } from '#lib/i18n.js';

import { sendFailure } from './send-failure';
import { SlashError } from './slash-commands';

export class ComposerFailure {
  message = $state<string | null>(null);
  retry = $state.raw<(() => void) | undefined>(undefined);
  needsSecuritySettings = $state(false);

  clear(): void {
    this.message = null;
    this.retry = undefined;
    this.needsSecuritySettings = false;
  }

  say(message: string): void {
    this.clear();
    this.message = message;
  }

  show(cause: unknown, retry?: () => void): void {
    const failure = sendFailure(cause);
    this.message = i18n.t(failure.key, failure.values);
    this.retry = failure.retryable ? retry : undefined;
    this.needsSecuritySettings =
      cause instanceof SlashError && cause.key === 'composer.slashShareHistory.no_cross_signing';
  }
}
