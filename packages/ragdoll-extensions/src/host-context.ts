export interface HostLifecycle {
  readonly phase: "running" | "suspending";
  readonly wakeSequence: number;
}

export interface HostPower {
  readonly source: "battery" | "external" | "unknown";
  readonly saver: "on" | "off" | "unknown";
}

export type HostAppWindow =
  | { readonly visibility: "visible"; readonly focused: boolean }
  | { readonly visibility: "hidden" | "closed"; readonly focused: false };

export interface HostConnectivity {
  readonly link: "available" | "offline" | "unknown";
  readonly cost: "metered" | "unmetered" | "unknown";
}

export interface HostContext {
  readonly lifecycle: HostLifecycle;
  readonly power: HostPower;
  readonly appWindow: HostAppWindow;
  readonly connectivity: HostConnectivity;
}

type Listener<T> = (current: T, previous: T) => void;

export interface HostSignal<T> {
  getSnapshot(): T;
  subscribe(listener: Listener<T>): () => void;
}

export type HostSignals = {
  readonly [K in keyof HostContext]: HostSignal<HostContext[K]>;
};

export interface HostContextController {
  readonly signals: HostSignals;
  readonly snapshot: HostSignal<HostContext>;
  update(patch: Partial<HostContext>): void;
}

/** A single observation may change several signals, especially after sleep. */
export function createHostContext(
  reportError: (error: unknown) => void,
): HostContextController {
  let current: HostContext = Object.freeze({
    lifecycle: Object.freeze({ phase: "running", wakeSequence: 0 }),
    power: Object.freeze({ source: "unknown", saver: "unknown" }),
    appWindow: Object.freeze({ visibility: "closed", focused: false }),
    connectivity: Object.freeze({ link: "unknown", cost: "unknown" }),
  });
  const listeners = new Set<Listener<HostContext>>();
  function select<T>(read: (value: HostContext) => T): HostSignal<T> {
    return Object.freeze({
      getSnapshot: () => read(current),
      subscribe(listener: Listener<T>) {
        const notify = (next: HostContext, previous: HostContext) => {
          const value = read(next);
          if (value !== read(previous)) {
            const result = listener(value, read(previous));
            // A consumer may use an async callback even with a void signature.
            void Promise.resolve(result).catch(reportError);
          }
        };
        listeners.add(notify);
        return () => {
          listeners.delete(notify);
        };
      },
    });
  }
  const signals: HostSignals = Object.freeze({
    lifecycle: select((s) => s.lifecycle),
    power: select((s) => s.power),
    appWindow: select((s) => s.appWindow),
    connectivity: select((s) => s.connectivity),
  });
  function retain<T extends object>(before: T, next: T | undefined): T {
    if (!next) return before;
    for (const field in next) {
      if (before[field] !== next[field]) return Object.freeze({ ...next });
    }
    return before;
  }
  function update(patch: Partial<HostContext>) {
    const previous = current;
    const lifecycle = retain(previous.lifecycle, patch.lifecycle);
    const power = retain(previous.power, patch.power);
    const connectivity = retain(previous.connectivity, patch.connectivity);
    const appWindow = retain(previous.appWindow, patch.appWindow);
    if (
      lifecycle === previous.lifecycle &&
      power === previous.power &&
      appWindow === previous.appWindow &&
      connectivity === previous.connectivity
    )
      return;
    const next = Object.freeze({ lifecycle, power, appWindow, connectivity });
    current = next;
    for (const listener of [...listeners]) {
      if (!listeners.has(listener)) continue;
      try {
        listener(next, previous);
      } catch (error) {
        reportError(error);
      }
    }
  }
  return { signals, snapshot: select((s) => s), update };
}
