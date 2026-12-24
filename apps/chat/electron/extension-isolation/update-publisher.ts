const INTERVAL_MS = 32;

/**
 * Sends the newest version of each thing that changed, about thirty times a
 * second at most. A change after a quiet period goes out at once.
 */
export class UpdatePublisher {
  private readonly waiting = new Map<string, () => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private sentAt = Number.NEGATIVE_INFINITY;

  changed(key: string, send: () => void): void {
    this.waiting.set(key, send);
    this.timer ??= setTimeout(
      () => this.flush(),
      Math.max(0, this.sentAt + INTERVAL_MS - performance.now()),
    );
  }

  /** Whoever waits for an answer sees the changes that came before it. */
  flush(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.waiting.size === 0) return;
    this.sentAt = performance.now();
    const sends = [...this.waiting.values()];
    this.waiting.clear();
    for (const send of sends) send();
  }
}
