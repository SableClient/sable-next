import type { Component, ComponentProps } from 'svelte';

import type StatusBadge from './StatusBadge.svelte';

export type OptionCard<Value extends string> = {
  value: Value;
  label: string;
  badge?: Pick<ComponentProps<typeof StatusBadge>, 'label' | 'variant'>;
  hint?: string;
  icon?: Component;
  disabled?: boolean;
};
