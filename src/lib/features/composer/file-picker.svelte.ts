import { pickFiles } from '#lib/platform/files.js';

export class FilePicker {
  input = $state<HTMLInputElement | null>(null);
  #picking = false;

  constructor(
    private readonly onFiles: (files: File[]) => Promise<void>,
    private readonly onFailed: () => void
  ) {}

  readonly pick = async (accept: string): Promise<void> => {
    if (this.#picking) return;
    this.#picking = true;
    try {
      const picked = await pickFiles(accept, this.onFailed);
      if (picked !== null) await this.onFiles(picked);
      else this.#browse(accept);
    } finally {
      this.#picking = false;
    }
  };

  readonly capture = (accept: string): void => {
    this.#browse(accept, 'environment');
  };

  readonly changed = (): void => {
    if (!this.input) return;
    void this.onFiles(Array.from(this.input.files ?? []));
    this.input.value = '';
  };

  #browse(accept: string, camera?: string): void {
    if (!this.input) return;
    this.input.accept = accept;
    if (camera) this.input.setAttribute('capture', camera);
    else this.input.removeAttribute('capture');
    this.input.click();
  }
}
