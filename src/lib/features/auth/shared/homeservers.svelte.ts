import { configuration } from '#lib/deployment/configuration.svelte.js';

export const homeservers = {
  get list(): readonly string[] {
    return configuration.base.homeservers.list;
  },
  get default(): string {
    return configuration.base.homeservers.default;
  },
  get allowCustom(): boolean {
    return configuration.base.homeservers.allowCustom;
  },
  get items(): { value: string; label: string; labelClass: string }[] {
    return this.list.map((value) => ({ value, label: value, labelClass: 'literal-label' }));
  },
};
