// Small adapter around Mutter's one-shot idle watch. Keeping the input-age
// recheck here makes the reset/deadline behavior testable with a deterministic
// clock without changing how production obtains global input age.
export interface IdleWatchSource {
  addIdleWatch(timeoutMs: number, callback: () => void): number;
  removeWatch(id: number): void;
  getIdleTime(): number;
}

export class InputIdleWatch {
  private watch = 0;

  constructor(
    private readonly source: IdleWatchSource,
    private readonly timeoutMs: number,
    private readonly onIdle: () => void,
  ) {}

  arm(): void {
    if (this.watch !== 0) return;
    this.watch = this.source.addIdleWatch(this.timeoutMs, () => {
      const fired = this.watch;
      this.watch = 0;
      if (fired !== 0) this.source.removeWatch(fired);
      if (this.source.getIdleTime() < this.timeoutMs) {
        this.arm();
        return;
      }
      this.onIdle();
    });
  }

  cancel(): void {
    if (this.watch === 0) return;
    this.source.removeWatch(this.watch);
    this.watch = 0;
  }
}
