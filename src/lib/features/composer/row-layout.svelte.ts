import type { ComposerEditor } from '#lib/editor/composer-editor.js';

import { isMultiline } from './composer-multiline';

export class RowLayout {
  row = $state<HTMLElement>();
  before = $state<HTMLElement>();
  after = $state<HTMLElement>();
  measurer = $state<HTMLElement>();
  multiline = $state(false);
  #frame: number | undefined;

  constructor(private readonly editor: () => ComposerEditor) {}

  readonly schedule = (): void => {
    this.#frame ??= requestAnimationFrame(() => {
      this.#frame = undefined;
      this.#measure();
    });
  };

  track(): void {
    $effect(() => {
      if (!this.row || typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(this.schedule);
      for (const element of [this.row, this.before, this.after])
        if (element) observer.observe(element);
      return () => {
        observer.disconnect();
      };
    });
  }

  dispose(): void {
    if (this.#frame !== undefined) cancelAnimationFrame(this.#frame);
  }

  #measure(): void {
    const editor = this.editor();
    const editable = editor.editable();
    if (!this.row || !this.measurer || !editable) return;
    this.multiline = isMultiline({
      text: editor.text(),
      row: this.row,
      before: this.before,
      after: this.after,
      editable,
      measurer: this.measurer,
    });
  }
}
