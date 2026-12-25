import { createRateLimit } from "../rate-limit.js";

const RESTART_BURST = 3;
const RESTART_REFILL_MS = 5 * 60_000;

export type ExtensionFailureKind = "never-started" | "keeps-stopping";

/**
 * Tracks extension activation failures, crash-restart rate budgets, and the
 * stopped-extension notice exposed to the UI.
 */
export class ExtensionRecoveryState {
  private readonly failures = new Map<string, ExtensionFailureKind>();
  private readonly restarts = new Map<string, () => boolean>();
  private reportedStopped: string | null = null;

  private readonly onStoppedExtensionChanged: (name: string | null) => void;

  constructor(onStoppedExtensionChanged: (name: string | null) => void) {
    this.onStoppedExtensionChanged = onStoppedExtensionChanged;
  }

  hasFailure(extensionId: string): boolean {
    return this.failures.has(extensionId);
  }

  recordStartFailure(extensionId: string): void {
    this.failures.set(extensionId, "never-started");
  }

  recordCrashStop(extensionId: string): void {
    this.failures.set(extensionId, "keeps-stopping");
  }

  clearFailure(extensionId: string): void {
    this.failures.delete(extensionId);
  }

  /** Returns the crash-restart rate limiter for `extensionId`. */
  prepareRestart(extensionId: string): () => boolean {
    const existing = this.restarts.get(extensionId);
    if (existing) return existing;
    const limiter = createRateLimit(RESTART_BURST, RESTART_REFILL_MS);
    this.restarts.set(extensionId, limiter);
    return limiter;
  }

  evict(extensionId: string): void {
    this.failures.delete(extensionId);
    this.restarts.delete(extensionId);
  }

  /** The name of an enabled extension that is off because it kept stopping, if any. */
  getStoppedExtension(
    resolveEnabledName: (extensionId: string) => string | null,
  ): string | null {
    for (const [extensionId, failure] of this.failures) {
      if (failure !== "keeps-stopping") continue;
      const name = resolveEnabledName(extensionId);
      if (name !== null) return name;
    }
    return null;
  }

  reportIfChanged(
    resolveEnabledName: (extensionId: string) => string | null,
  ): void {
    const name = this.getStoppedExtension(resolveEnabledName);
    if (name === this.reportedStopped) return;
    this.reportedStopped = name;
    this.onStoppedExtensionChanged(name);
  }
}
