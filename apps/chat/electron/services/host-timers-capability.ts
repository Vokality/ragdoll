import type { HostTimersCapability } from "@vokality/ragdoll-extensions";

export function createHostTimersCapability(
  reportError: (error: unknown) => void,
  onResume?: HostTimersCapability["onResume"],
): HostTimersCapability {
  const timers = new Map<symbol, ReturnType<typeof setTimeout>>();
  // An error that escapes a timer would end the whole process.
  const run = (callback: () => void): void => {
    try {
      callback();
    } catch (error) {
      reportError(error);
    }
  };
  const clear = (handle: unknown): void => {
    if (typeof handle !== "symbol") return;
    const timer = timers.get(handle);
    if (!timer) return;
    clearTimeout(timer);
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
      timers.set(handle, timer);
      return handle;
    },
    clearTimeout: clear,
    setInterval(callback, intervalMs) {
      const handle = Symbol("interval");
      timers.set(
        handle,
        setInterval(() => run(callback), intervalMs),
      );
      return handle;
    },
    clearInterval: clear,
  };
}
