import {
  dailySummarySchema,
  milestoneSchema,
  type DailySummary,
  type HostDailyActivity,
  type HostSignal,
  type Milestone,
  type Sky,
} from "@vokality/ragdoll-extensions";

function channel<T>(initial: T) {
  let current = initial;
  const listeners = new Set<(value: T, previous: T) => void>();
  const signal: HostSignal<T> = {
    getSnapshot: () => current,
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
  function publish(next: T) {
    if (next === current) return;
    const previous = current;
    current = next;
    for (const fn of listeners) {
      try {
        fn(next, previous);
      } catch (error) {
        console.error("Daily summary listener failed", error);
      }
    }
  }
  return { signal, publish };
}

/** Only trusted Vokality extensions get a role. Never expose the producer's private storage. */
export class DailyActivityService {
  private readonly summaries = channel<readonly DailySummary[]>(
    Object.freeze([]),
  );
  private readonly sky = channel<Sky | undefined>(undefined);
  private readonly sources = new Map<string, DailySummary>();
  private readonly grants = new Map<string, AbortController>();
  private readonly receivers = new Set<(event: Milestone) => Promise<void>>();

  private update() {
    this.summaries.publish(Object.freeze([...this.sources.values()]));
    this.sky.publish(this.sources.get("weather-companion")?.sky);
  }

  release(id: string) {
    this.grants.get(id)?.abort();
    this.grants.delete(id);
    if (this.sources.delete(id)) this.update();
  }

  grant(id: string): HostDailyActivity | undefined {
    const kind =
      id === "tasks"
        ? "task"
        : id === "habits"
          ? "habit"
          : id === "pomodoro"
            ? "focus"
            : id === "flash-cards"
              ? "review"
              : undefined;
    if (
      !kind &&
      id !== "weather-companion" &&
      id !== "garden" &&
      id !== "daily-briefing"
    )
      return;
    this.release(id);
    const grant = new AbortController();
    this.grants.set(id, grant);
    const { signal } = grant;
    function scoped<T>(source: HostSignal<T>): HostSignal<T> {
      return {
        getSnapshot: () => {
          if (signal.aborted) throw new Error("Inactive companion");
          return source.getSnapshot();
        },
        subscribe(fn) {
          if (signal.aborted) throw new Error("Inactive companion");
          const stop = source.subscribe(fn);
          signal.addEventListener("abort", stop, { once: true });
          return () => {
            signal.removeEventListener("abort", stop);
            stop();
          };
        },
      };
    }
    if (id === "daily-briefing")
      return { summaries: scoped(this.summaries.signal) };
    const publish = (value: DailySummary | null) => {
      if (signal.aborted) return;
      if (value) {
        const current = this.sources.get(id);
        if (
          current?.title === value.title &&
          current.detail === value.detail &&
          current.sky === value.sky &&
          current.night === value.night
        )
          return;
        this.sources.set(id, Object.freeze(dailySummarySchema.parse(value)));
      } else if (!this.sources.delete(id)) return;
      this.update();
    };
    if (id === "garden")
      return {
        publish,
        sky: scoped(this.sky.signal),
        onMilestone: (receive) => {
          if (signal.aborted) throw new Error("Inactive garden");
          this.receivers.add(receive);
          const stop = () => {
            this.receivers.delete(receive);
          };
          signal.addEventListener("abort", stop, { once: true });
          return () => {
            signal.removeEventListener("abort", stop);
            stop();
          };
        },
      };
    if (!kind) return { publish };
    return {
      publish,
      celebrate: async (input) => {
        if (signal.aborted) return;
        const event = Object.freeze(milestoneSchema.parse(input));
        if (event.kind !== kind) throw new Error("Unexpected achievement type");
        for (const receive of this.receivers) {
          // A garden storage failure must never undo a completed task.
          try {
            await receive(event);
          } catch (error) {
            console.error("Could not save garden progress", error);
          }
        }
      },
    };
  }
  destroy() {
    for (const id of this.grants.keys()) this.release(id);
  }
}
