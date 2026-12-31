import { gifSearchAvailable } from '#lib/gif/providers.js';
import { runtimeConfig, type RuntimeConfig } from '#lib/config/runtime-config.js';
import { preferences } from '#lib/settings/preferences.svelte.js';
import type { BoardTab } from '#lib/features/emotes/emote-board.js';
import { isDialogOpen, isEditableTarget, matchesBinding } from '#lib/ui/shortcuts/binding.js';
import { bindingFor } from '#lib/ui/shortcuts/bindings.svelte.js';
import { isMacPlatform } from '#lib/ui/shortcuts/global-shortcuts.js';
import type { ShortcutId } from '#lib/ui/shortcuts/shortcuts.js';

import { MENU_SELECTOR } from './type-to-focus';

const SHORTCUTS: readonly [ShortcutId, BoardTab][] = [
  ['composer.toggleEmojiPicker', 'emoticon'],
  ['composer.toggleStickerPicker', 'sticker'],
  ['composer.toggleGifPicker', 'gif'],
];

let lastFocusedRow: HTMLElement | undefined;

interface BoardStateOptions {
  row: () => HTMLElement | undefined;
  sendsGifs: () => boolean;
  onBeforeOpen: () => void;
}

export class BoardState {
  open = $state(false);
  tab = $state<BoardTab>('emoticon');
  query = $state('');
  #config = $state.raw<RuntimeConfig | null>(null);
  readonly canSearchGifs = $derived.by(
    () =>
      this.options.sendsGifs() &&
      this.#config !== null &&
      this.#config.embeds.serviceUrl !== null &&
      gifSearchAvailable(this.#config.gifs, preferences.gifProvider, preferences.reuploadGifs)
  );

  constructor(private readonly options: BoardStateOptions) {}

  track(): void {
    $effect(() => {
      let cancelled = false;
      void runtimeConfig().then((loaded) => {
        if (!cancelled) this.#config = loaded;
      });
      return () => {
        cancelled = true;
      };
    });
  }

  rowFocused(): void {
    lastFocusedRow = this.options.row();
  }

  searchGifs(query: string): void {
    this.tab = 'gif';
    this.query = query;
    this.open = true;
  }

  toggle(event: KeyboardEvent): boolean {
    if (!this.open && !this.#canOpen(event)) return false;

    for (const [id, tab] of SHORTCUTS) {
      const binding = bindingFor(id);
      if (!binding || !matchesBinding(binding, event, isMacPlatform())) continue;
      if (tab === 'gif' && !this.canSearchGifs) return false;

      event.preventDefault();
      if (this.open && this.tab === tab) this.open = false;
      else {
        this.options.onBeforeOpen();
        this.tab = tab;
        this.open = true;
      }
      return true;
    }
    return false;
  }

  #canOpen(event: KeyboardEvent): boolean {
    if (isDialogOpen()) return false;
    const row = this.options.row();
    if (row?.contains(event.target as Node | null)) return true;
    if (isEditableTarget(event.target) || document.querySelector(MENU_SELECTOR) !== null)
      return false;
    return !lastFocusedRow?.isConnected || lastFocusedRow === row;
  }
}
