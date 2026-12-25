import type { HostTimersCapability } from "@vokality/ragdoll-extensions";

export interface DisposableHostTimersCapability extends HostTimersCapability {
  dispose(): void;
}

export function createHostTimersCapability(
  reportError: (error: unknown) => void,
  onResume?: HostTimersCapability["onResume"],
): DisposableHostTimersCapability {
  const timers = new Map<
    symbol,
    {
      kind: "timeout" | "interval";
      timer: ReturnType<typeof setTimeout> | ReturnType<typeof setInterval>;
    }
  >();
  // An error that escapes a timer would end the whole process.
  const run = (callback: () => void): void => {
    try {
      callback();
    } catch (error) {
      reportError(error);
    }
  };
  const clearHandle = (handle: unknown): void => {
    if (typeof handle !== "symbol") return;
    const entry = timers.get(handle);
    if (!entry) return;
    if (entry.kind === "interval") clearInterval(entry.timer);
    else clearTimeout(entry.timer);
    timers.delete(handle);
  };
  return {
    onResume,
    setTimeout(callback, delayMs) {
      const handle = Symbol("timeout");
      const timer = setTimeout(() => {
        timers.delete(handle);
        run(callback);
      }, delayMs);
      timers.set(handle, { kind: "timeout", timer });
      return handle;
    },
    clearTimeout: clearHandle,
    setInterval(callback, intervalMs) {
      const handle = Symbol("interval");
      timers.set(handle, {
        kind: "interval",
        timer: setInterval(() => run(callback), intervalMs),
      });
      return handle;
    },
    clearInterval: clearHandle,
    dispose() {
      for (const entry of timers.values()) {
        if (entry.kind === "interval") clearInterval(entry.timer);
        else clearTimeout(entry.timer);
      }
      timers.clear();
    },
  };
}
