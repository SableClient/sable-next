import { tick } from 'svelte';

import type { TimelineItemView } from '#src/generated/protocol';
import type { TimelineEntry, TimelineWindow } from '#lib/timeline/timeline-window.js';
import { flushed } from '#lib/ui/flushed.js';
import { rovingFocus } from '#lib/ui/roving-focus.js';
import { isComposingKey, isDialogOpen, isEditableTarget } from '#lib/ui/shortcuts/binding.js';
import { isMacPlatform } from '#lib/ui/shortcuts/global-shortcuts.js';

import { isSelectable, type MessageSelection } from '../messages/message-selection.svelte.js';
import type { TimelineEventIndex } from './timeline-event-index';
import type { RowValue } from './timeline-rows.svelte.js';

const MARKER = 'article:is(.unread, .read-marker)';
const ARTICLE = `article:is(.message, .member-group, .before-join-group):not([aria-hidden="true"]), ${MARKER}`;
const PAGE_ITEMS = 8;
const FOCUSABLE = 'button, a[href], input, textarea, select, [tabindex]';

interface TimelineKeyboardOptions {
  viewport: () => HTMLElement | null;
  entries: () => readonly TimelineEntry<RowValue>[];
  engine: () => TimelineWindow<RowValue> | null;
  events: () => TimelineEventIndex;
  selection: MessageSelection;
  active: () => boolean;
  clearSelection: () => void;
  onLeaveTarget: () => void;
  onReachOldest: () => void;
}

function isArticleEntry({ item }: RowValue): boolean {
  return item.row !== 'annotation' || item.content.kind === 'read_marker';
}

export class TimelineKeyboard {
  readonly feed = rovingFocus({
    orientation: 'vertical',
    selector: ARTICLE,
    page: PAGE_ITEMS,
    contain: FOCUSABLE,
    initial: (items) => items.at(-1),
    restoreFocus: false,
    onBoundary: (move, from, distance) => void this.#moveFocus(move, from, distance),
    annotate: (item) => {
      const row = item.closest<HTMLElement>('[data-index]');
      const position = row ? String(Number(row.dataset.index) + 1) : null;
      if (position && item.getAttribute('aria-posinset') !== position) {
        item.setAttribute('aria-posinset', position);
        item.setAttribute('aria-setsize', '-1');
      }
    },
  });

  constructor(private readonly options: TimelineKeyboardOptions) {
    $effect.pre(() => {
      if (options.entries().some((entry) => entry.value.item.content.kind === 'read_marker'))
        return;
      const viewport = options.viewport();
      const marker = document.activeElement;
      if (!viewport?.contains(marker) || !marker?.matches(MARKER)) return;
      const articles = [...viewport.querySelectorAll<HTMLElement>(ARTICLE)];
      articles[articles.findIndex((article) => article === marker) + 1]?.focus({
        preventScroll: true,
      });
    });
  }

  articleFor(key: string): HTMLElement | null | undefined {
    return this.options
      .viewport()
      ?.querySelector<HTMLElement>(`[data-timeline-key="${CSS.escape(key)}"] :is(${ARTICLE})`);
  }

  restoreAfterSelection(): void {
    const activeElement = document.activeElement;
    const shouldRestore =
      activeElement === null ||
      activeElement === document.body ||
      Boolean(activeElement.closest('.selection-bar, [role="dialog"]'));
    if (!shouldRestore) return;
    const fallback =
      this.options.viewport()?.querySelector<HTMLElement>(`:is(${ARTICLE})[tabindex="0"]`) ??
      this.options.viewport()?.querySelector<HTMLElement>(ARTICLE);
    void tick().then(() => {
      if (
        fallback &&
        (document.activeElement === null ||
          document.activeElement === document.body ||
          !document.activeElement.isConnected)
      ) {
        fallback.focus();
      }
    });
  }

  readonly selectionKeydown = (event: KeyboardEvent): void => {
    if (
      event.defaultPrevented ||
      isComposingKey(event) ||
      !this.options.active() ||
      !this.options.selection.active
    )
      return;
    if (event.target instanceof Element && event.target.closest('[role="dialog"], [role="menu"]')) {
      return;
    }
    const plain = !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
    if (event.key === 'Escape' && !event.repeat && plain) {
      event.preventDefault();
      this.options.clearSelection();
      return;
    }
    const mod = isMacPlatform() ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
    if (
      mod &&
      !event.altKey &&
      !event.shiftKey &&
      event.key.toLowerCase() === 'a' &&
      !isEditableTarget(event.target) &&
      !isDialogOpen()
    ) {
      event.preventDefault();
      this.options.selection.selectAll();
    }
  };

  readonly feedKeydown = (event: KeyboardEvent): void => {
    const target = event.target;
    if (!(target instanceof HTMLElement) || event.defaultPrevented || isComposingKey(event)) return;
    const article = target.closest<HTMLElement>(ARTICLE);
    if (!article) return;
    const plain = !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
    if (
      !this.options.selection.active &&
      (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey))
    ) {
      event.preventDefault();
      this.#openMenu(article);
    } else if (
      target === article &&
      (event.key === ' ' || (this.options.selection.active && event.key === 'Enter'))
    ) {
      const shiftOnly = event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey;
      if (!plain && !(shiftOnly && this.options.selection.active)) return;
      const item = this.#itemFor(article);
      if (!item || !isSelectable(item)) return;
      event.preventDefault();
      if (shiftOnly) this.options.selection.selectRange(item);
      else this.options.selection.toggle(item);
    } else if (target === article && plain && (event.key === 'Enter' || event.key === 'F2')) {
      const control =
        article.querySelector<HTMLElement>('.message-actions button') ??
        article.querySelector<HTMLElement>(FOCUSABLE);
      if (!control) return;
      event.preventDefault();
      control.focus();
    } else if (target !== article && plain && event.key === 'Escape' && !isEditableTarget(target)) {
      event.preventDefault();
      if (this.options.selection.active) this.options.clearSelection();
      article.focus();
    }
  };

  async #moveFocus(move: 'start' | 'end', from: HTMLElement, distance: number): Promise<void> {
    const engine = this.options.engine();
    const entries = this.options.entries();
    const key = from.closest<HTMLElement>('[data-timeline-key]')?.dataset.timelineKey;
    const at = entries.findIndex((entry) => entry.key === key);
    if (!engine || at < 0) return;
    const ahead = move === 'end' ? entries.slice(at + 1) : entries.slice(0, at).reverse();
    const candidates = ahead.filter((entry) => isArticleEntry(entry.value));
    const target =
      distance === Infinity
        ? candidates.at(-1)
        : candidates[Math.min(distance, candidates.length) - 1];
    if (!target) {
      if (move === 'start') this.options.onReachOldest();
      return;
    }
    let article = this.articleFor(target.key);
    if (!article) {
      this.options.onLeaveTarget();
      if (!(await engine.jumpTo(target.key, 'center'))) return;
      await flushed();
      article = this.articleFor(target.key);
    }
    article?.focus();
  }

  #openMenu(article: HTMLElement): void {
    const rect = article.getBoundingClientRect();
    const top = Math.max(
      rect.top,
      this.options.viewport()?.getBoundingClientRect().top ?? rect.top
    );
    article.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: rect.left + Math.min(rect.width / 2, 48),
        clientY: top + Math.min(rect.height / 2, 24),
      })
    );
  }

  #itemFor(article: HTMLElement): TimelineItemView | null {
    if (!article.matches('.message')) return null;
    const eventId = article.closest<HTMLElement>('[data-event-id]')?.dataset.eventId;
    return eventId ? this.options.events().get(eventId) : null;
  }
}
