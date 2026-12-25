import type { HostSignal } from "./host-context.js";
import type {
  ExtensionManifest,
  ExtensionHostEnvironment,
  ExtensionHostCapability,
} from "./types.js";

export interface ScopedHostEnvironment {
  readonly host: ExtensionHostEnvironment;
  releaseSignals(): void;
}

/** A failed activation never returns a disposer. Bind subscriptions to registration. */
export function scopeHostSignals(
  environment: ExtensionHostEnvironment,
  manifest: ExtensionManifest,
): ScopedHostEnvironment {
  const requested = new Set([
    ...manifest.requiredCapabilities,
    ...manifest.optionalCapabilities,
  ]);
  const capabilities = new Set(environment.capabilities);
  const disposers = new Set<() => void>();
  let closed = false;
  function track(subscribe: () => () => void) {
    if (closed) throw new Error("Extension is unloaded");
    const unsubscribe = subscribe();
    const stop = () => {
      if (disposers.delete(stop)) unsubscribe();
    };
    disposers.add(stop);
    return stop;
  }
  function grant<T>(
    name: ExtensionHostCapability,
    signal?: HostSignal<T>,
  ): HostSignal<T> | undefined {
    if (!requested.has(name) || !capabilities.has(name) || !signal) {
      capabilities.delete(name);
      return undefined;
    }
    return {
      getSnapshot: () => signal.getSnapshot(),
      subscribe: (listener) => track(() => signal.subscribe(listener)),
    };
  }
  function grantCapability<T>(
    name: ExtensionHostCapability,
    value?: T,
  ): T | undefined {
    if (
      !requested.has(name) ||
      !capabilities.has(name) ||
      value === undefined
    ) {
      capabilities.delete(name);
      return undefined;
    }
    return value;
  }
  const timers = grantCapability("timers", environment.timers);
  const resume = timers?.onResume;
  const host: ExtensionHostEnvironment = {
    capabilities,
    lifecycle: grant("lifecycle", environment.lifecycle),
    power: grant("power", environment.power),
    appWindow: grant("appWindow", environment.appWindow),
    connectivity: grant("connectivity", environment.connectivity),
    dailyActivity: grantCapability("dailyActivity", environment.dailyActivity),
    storage: grantCapability("storage", environment.storage),
    notifications: grantCapability("notifications", environment.notifications),
    conversationEvents: grantCapability(
      "conversationEvents",
      environment.conversationEvents,
    ),
    scheduler: grantCapability("scheduler", environment.scheduler),
    ipc: grantCapability("ipc", environment.ipc),
    logger: grantCapability("logger", environment.logger),
    oauth: grantCapability("oauth", environment.oauth),
    config: grantCapability("config", environment.config),
    timers:
      timers && resume
        ? {
            setTimeout: timers.setTimeout.bind(timers),
            clearTimeout: timers.clearTimeout.bind(timers),
            setInterval: timers.setInterval.bind(timers),
            clearInterval: timers.clearInterval.bind(timers),
            onResume: (listener) => track(() => resume.call(timers, listener)),
          }
        : timers,
  };
  return {
    host,
    releaseSignals() {
      closed = true;
      for (const stop of disposers) {
        try {
          stop();
        } catch (error) {
          environment.logger?.error("Failed to unsubscribe host signal", {
            error: String(error),
          });
        }
      }
    },
  };
}
