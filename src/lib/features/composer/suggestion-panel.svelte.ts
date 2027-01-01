import type { AutocompleteQuery, Suggestion } from '#lib/editor/autocomplete.js';
import type { NavigationKey } from '#lib/editor/composer-editor.js';

export class SuggestionPanel {
  query = $state.raw<AutocompleteQuery | null>(null);
  #dismissedAt = $state<number | null>(null);
  #index = $state(0);
  readonly open = $derived(this.query !== null && this.#dismissedAt !== this.query.start);
  readonly suggestions = $derived.by(() => this.find(this.query));
  readonly active = $derived(Math.min(this.#index, Math.max(0, this.suggestions.length - 1)));

  constructor(
    private readonly find: (query: AutocompleteQuery | null) => Suggestion[],
    private readonly commit: (suggestion: Suggestion) => void
  ) {}

  show(next: AutocompleteQuery | null): void {
    if (!next) this.#dismissedAt = null;
    this.query = next;
  }

  selectFirst(): void {
    this.#index = 0;
  }

  navigate(key: NavigationKey): boolean {
    if (key === 'Escape') {
      this.#dismissedAt = this.query?.start ?? null;
      return true;
    }
    const count = this.suggestions.length;
    if (count === 0) return false;
    if (key === 'ArrowDown') this.#index = (this.active + 1) % count;
    else if (key === 'ArrowUp') this.#index = (this.active - 1 + count) % count;
    else this.commit(this.suggestions[this.active]);
    return true;
  }
}
