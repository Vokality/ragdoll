import { z } from "zod";
import { createOperationQueue } from "./operation-queue.js";
import type { ExtensionHostEnvironment } from "./types/host-environment.js";
import { localDay, watchLocalTime } from "./daily-activity.js";

/** Publish only validated, durable revisions. Compute the next value inside the queue. */
export async function openLocalState<T>(
  host: ExtensionHostEnvironment,
  id: string,
  schema: z.ZodType<T>,
  initial: T,
) {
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

export const reminderSchema = z.strictObject({
  enabled: z.boolean(),
  lastDay: z.iso.date().optional(),
});
export type DailyReminder = z.infer<typeof reminderSchema>;

/** Keep reminders local. Catch up during the scheduled hour only, at most once per date. */
export function scheduleReminder(
  host: ExtensionHostEnvironment,
  hour: number,
  claim: (day: string) => Promise<string | undefined>,
  title: string,
) {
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
