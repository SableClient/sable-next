import { configuration } from '#lib/deployment/configuration.svelte.js';
import { loginConfiguration } from '#lib/deployment/deployment.js';

export const passwordFields = {
  get hidden(): boolean {
    return (
      configuration.base.hideUsernamePasswordFields ||
      loginConfiguration().hideUsernamePasswordFields
    );
  },
};
