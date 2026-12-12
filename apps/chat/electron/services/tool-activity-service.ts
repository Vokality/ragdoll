import type { ToolActivity } from "../../shared/extensions.js";

const REVEAL_DELAY_MS = 150;

/** The agent executes tools sequentially. Only a live foreground call can own the cue. */
export class ToolActivityService {
  private current: ToolActivity | null = null;
  private owner: string | null = null;

  constructor(
    private readonly publish: (activity: ToolActivity | null) => void,
  ) {}

  snapshot(): ToolActivity | null {
    return this.current;
  }

  begin(id: string, activity: ToolActivity, signal?: AbortSignal): () => void {
    if (signal?.aborted) return () => {};
    this.owner = id;
    this.update(null);
    const timer = setTimeout(() => {
      if (this.owner === id) this.update(activity);
    }, REVEAL_DELAY_MS);
    const end = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", end);
      if (this.owner !== id) return;
      this.owner = null;
      this.update(null);
    };
    signal?.addEventListener("abort", end, { once: true });
    return end;
  }

  private update(next: ToolActivity | null) {
    if (this.current === next) return;
    this.current = next;
    this.publish(next);
  }
}
