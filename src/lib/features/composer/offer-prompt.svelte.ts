import type { NavigationKey } from '#lib/editor/composer-editor.js';
import type { ComposerOffer } from '#lib/editor/offers.js';
import { i18n } from '#lib/i18n.js';
import { preferences, setPreference } from '#lib/settings/preferences.svelte.js';
import { toasts } from '#lib/ui/toasts.svelte.js';

export type OfferChoice = 'once' | 'always' | 'never';

const keyOf = (offer: ComposerOffer) => `${offer.rule.id}:${String(offer.from)}:${offer.text}`;

export class OfferPrompt {
  offer = $state.raw<ComposerOffer | null>(null);
  index = $state(0);
  #dismissed = $state<string | null>(null);
  readonly pending = $derived(
    this.offer !== null &&
      preferences[this.offer.rule.mode] === 'ask' &&
      this.#dismissed !== keyOf(this.offer)
  );
  readonly choices = $derived.by(() => {
    if (!this.offer) return [];
    const { strings } = this.offer.rule;
    return [
      { choice: 'once' as const, label: i18n.t(strings.once) },
      {
        choice: 'always' as const,
        label: i18n.t(strings.always),
        hint: i18n.t(strings.alwaysHint),
      },
      { choice: 'never' as const, label: i18n.t(strings.never), hint: i18n.t(strings.neverHint) },
    ];
  });

  constructor(private readonly accept: (offer: ComposerOffer) => void) {}

  show(next: ComposerOffer | null): void {
    if (next?.from !== this.offer?.from || next?.text !== this.offer?.text) this.index = 0;
    this.offer = next;
  }

  choose(choice: OfferChoice): void {
    const current = this.offer;
    if (!current) return;
    if (choice !== 'never') this.accept(current);
    if (choice === 'once') return;
    const { mode, strings } = current.rule;
    setPreference(mode, choice);
    toasts.undoable(i18n.t(choice === 'always' ? strings.enabled : strings.disabled), {
      label: i18n.t('common.undo'),
      onUndo: () => {
        setPreference(mode, 'ask');
      },
    });
  }

  navigate(key: NavigationKey): boolean {
    if (!this.offer || key === 'Enter') return false;
    if (key === 'Escape') {
      this.#dismissed = keyOf(this.offer);
    } else if (key === 'Tab') {
      this.choose(this.choices[this.index].choice);
    } else {
      const step = key === 'ArrowDown' ? 1 : this.choices.length - 1;
      this.index = (this.index + step) % this.choices.length;
    }
    return true;
  }
}
