import type { PanelProgress } from "@vokality/ragdoll-extensions";
import type { ToolActivity } from "../../shared/extensions.js";

const REVEAL_DELAY_MS = 150;

export interface ToolActivityHandle {
  /** Show progress on the cue. Ignored once the call no longer owns it. */
  progress(progress: PanelProgress): void;
  end(): void;
}

/** The agent executes tools sequentially. Only a live foreground call can own the cue. */
export class ToolActivityService {
  private current: ToolActivity | null = null;
  private owner: string | null = null;

  private readonly publish: (activity: ToolActivity | null) => void;

  constructor(publish: (activity: ToolActivity | null) => void) {
    this.publish = publish;
  }

  snapshot(): ToolActivity | null {
    return this.current;
  }

  begin(
    id: string,
    activity: ToolActivity,
    signal?: AbortSignal,
  ): ToolActivityHandle {
    if (signal?.aborted) return { progress: () => {}, end: () => {} };
    this.owner = id;
    this.update(null);
    let latest = activity;
    let revealed = false;
    const timer = setTimeout(() => {
      revealed = true;
      if (this.owner === id) this.update(latest);
    }, REVEAL_DELAY_MS);
    const end = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", end);
      if (this.owner !== id) return;
      this.owner = null;
      this.update(null);
    };
    signal?.addEventListener("abort", end, { once: true });
    return {
      progress: (progress) => {
        latest = { ...activity, progress };
        if (revealed && this.owner === id) this.update(latest);
      },
      end,
    };
  }

  private update(next: ToolActivity | null) {
    if (this.current === next) return;
    this.current = next;
    this.publish(next);
  }
}
