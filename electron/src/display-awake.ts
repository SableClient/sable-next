export interface PowerSaveBlocker {
  start(type: 'prevent-display-sleep'): number;
  stop(id: number): void;
}

export class DisplayAwake {
  private id: number | null = null;

  constructor(private readonly blocker: PowerSaveBlocker) {}

  set(on: boolean): void {
    if (on === (this.id !== null)) return;
    if (on) {
      this.id = this.blocker.start('prevent-display-sleep');
    } else if (this.id !== null) {
      this.blocker.stop(this.id);
      this.id = null;
    }
  }
}
