import { z } from "zod";
import { createOperationQueue } from "./operation-queue.js";
import type { ExtensionHostEnvironment } from "./types/host-environment.js";
import { localDay, watchLocalTime } from "./daily-activity.js";

export interface LocalStateStore<T> {
  get(): T;
  subscribe(callback: () => void): () => void;
  update(reduce: (previous: T) => T): Promise<T>;
  close(): Promise<void>;
}

/** Publish only validated, durable revisions. Compute the next value inside the queue. */
export async function openLocalState<T>(
  host: ExtensionHostEnvironment,
  id: string,
  schema: z.ZodType<T>,
  initial: T,
): Promise<LocalStateStore<T>> {
  const storage = host.storage;
  if (!storage) throw new Error("Storage required");
  const stored = await storage.read(id, "state");
  let value = schema.parse(stored ?? initial);
  const queue = createOperationQueue();
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    subscribe(callback: () => void) {
      listeners.add(callback);
      return () => {
        listeners.delete(callback);
      };
    },
    update: (reduce: (previous: T) => T) =>
      queue.enqueue(async () => {
        const next = reduce(value);
        if (next === value) return value;
        const parsed = schema.parse(next);
        await storage.write(id, "state", parsed);
        value = parsed;
        for (const listener of listeners) {
          try {
            listener();
          } catch (error) {
            host.logger?.error("Could not render saved extension state", {
              error: String(error),
            });
          }
        }
        return value;
      }),
    close() {
      listeners.clear();
      return queue.close();
    },
  };
}

export interface DailyReminder {
  enabled: boolean;
  lastDay?: string;
}

export const reminderSchema: z.ZodType<DailyReminder> = z.strictObject({
  enabled: z.boolean(),
  lastDay: z.iso.date().optional(),
});

/** Keep reminders local. Catch up during the scheduled hour only, at most once per date. */
export function scheduleReminder(
  host: ExtensionHostEnvironment,
  hour: number,
  claim: (day: string) => Promise<string | undefined>,
  title: string,
): () => void {
  let disposed = false;
  function check() {
    if (disposed || !host.notifications || new Date().getHours() !== hour)
      return;
    void claim(localDay())
      .then((body) => {
        if (body && !disposed) host.notifications?.({ title, body });
      })
      .catch((error) =>
        host.logger?.error("Could not schedule reminder", {
          error: String(error),
        }),
      );
  }
  const stop = watchLocalTime(host, hour, check);
  check();
  return () => {
    disposed = true;
    stop();
  };
}
