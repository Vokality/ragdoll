import { setSystemTime } from "bun:test";
import type { HostTimersCapability } from "@vokality/ragdoll-extensions";

/** Far more than any test needs. A timer that always starts another ends here. */
const MOST_RUNS = 10_000;

interface PendingTimer {
  callback: () => void;
  at: number;
  everyMs?: number;
}

/** Timers that run when a test moves the clock, in the order they come due. */
export function virtualTimers() {
  const pending = new Map<symbol, PendingTimer>();
  const add = (callback: () => void, delayMs: number, everyMs?: number) => {
    const handle = Symbol("timer");
    pending.set(handle, { callback, at: Date.now() + delayMs, everyMs });
    return handle;
  };
  const remove = (handle: unknown) => {
    if (typeof handle === "symbol") pending.delete(handle);
  };
  const timers: HostTimersCapability = {
    setTimeout: (callback, delayMs) => add(callback, delayMs),
    setInterval: (callback, everyMs) => add(callback, everyMs, everyMs),
    clearTimeout: remove,
    clearInterval: remove,
  };
  /** Move to a local time, letting the work each timer starts finish. */
  async function advanceTo(local: string) {
    const target = new Date(local).getTime();
    for (let runs = 0; ; runs += 1) {
      const [due] = [...pending].sort(([, a], [, b]) => a.at - b.at);
      if (!due || due[1].at > target) break;
      if (runs === MOST_RUNS)
        throw new Error(`Timers were still due after ${MOST_RUNS} runs`);
      const [handle, timer] = due;
      setSystemTime(Math.max(timer.at, Date.now()));
      if (timer.everyMs) timer.at = Date.now() + timer.everyMs;
      else pending.delete(handle);
      timer.callback();
      await new Promise(setImmediate);
    }
    setSystemTime(target);
  }
  return { timers, pending, advanceTo };
}
