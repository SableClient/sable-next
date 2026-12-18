import { SvelteURL } from 'svelte/reactivity';
import { vi } from 'vitest';

export { afterNavigate, beforeNavigate } from './app-navigation.js';

class RoutedPage {
  url = $state.raw(new SvelteURL('/', location.origin));
  params = $state.raw<Record<string, string>>({});
  route = { id: null as string | null };
  state = $state.raw<Record<string, unknown>>({});
}

export const page = new RoutedPage();

type GotoOptions = { state?: Record<string, unknown> };

export const goto = vi.fn((href: string, options?: GotoOptions) => {
  if (href) page.url = new SvelteURL(href, page.url);
  page.state = { ...options?.state };
  return Promise.resolve();
});

export function visit(path: string, params: Record<string, string> = {}): void {
  page.url = new SvelteURL(path, location.origin);
  page.params = params;
  page.state = {};
}
