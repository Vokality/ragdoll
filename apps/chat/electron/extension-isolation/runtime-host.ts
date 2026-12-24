import {
  createHostContext,
  type ConfigValues,
  type DailySummary,
  type ExtensionHostEnvironment,
  type HostDailyActivity,
  type HostSignal,
  type Milestone,
  type OAuthState,
  type Sky,
} from "@vokality/ragdoll-extensions";
import { createHostSchedulerCapability } from "../services/host-scheduler-capability.js";
import { createHostTimersCapability } from "../services/host-timers-capability.js";
import { describeValue } from "./describe-value.js";
import {
  extensionMethods,
  hostMethods,
  type HostDescription,
  type LogLine,
} from "./protocol.js";
import type { RpcMethod, RpcPeer } from "./rpc.js";

/** A value the app owns, copied here so the extension can read it at once. */
function mirror<T>(initial: T, reportError: (error: unknown) => void) {
  let current = initial;
  const listeners = new Set<(value: T, previous: T) => void>();
  const signal: HostSignal<T> = {
    getSnapshot: () => current,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  return {
    signal,
    update(next: T) {
      const previous = current;
      current = next;
      for (const listener of [...listeners]) {
        try {
          listener(next, previous);
        } catch (error) {
          reportError(error);
        }
      }
    },
  };
}

/** Where the environment reports what it was given or what went wrong. */
export interface RuntimeReports {
  log(line: LogLine): void;
  reportError(error: unknown): void;
}

/** The environment an extension sees inside its process. */
export function createRuntimeHost(
  peer: RpcPeer,
  description: HostDescription,
  { log, reportError }: RuntimeReports,
): ExtensionHostEnvironment {
  const { signals: initialSignals, config, oauth, daily } = description;
  const capabilities = new Set(description.capabilities);
  const tell = <Params>(method: RpcMethod<Params, unknown>, params: Params) =>
    void peer.call(method, params).catch(reportError);

  const context = createHostContext(reportError);
  context.update(initialSignals);
  peer.serve(extensionMethods.signalsChanged, (patch) => {
    context.update(patch);
  });

  const resumeListeners = new Set<() => void>();
  peer.serve(extensionMethods.resumed, () => {
    for (const listener of [...resumeListeners]) {
      try {
        listener();
      } catch (error) {
        reportError(error);
      }
    }
  });
  const timers = createHostTimersCapability(reportError, (listener) => {
    resumeListeners.add(listener);
    return () => resumeListeners.delete(listener);
  });

  return {
    capabilities,
    timers: capabilities.has("timers") ? timers : undefined,
    scheduler: capabilities.has("scheduler")
      ? createHostSchedulerCapability(timers)
      : undefined,
    lifecycle: capabilities.has("lifecycle")
      ? context.signals.lifecycle
      : undefined,
    power: capabilities.has("power") ? context.signals.power : undefined,
    appWindow: capabilities.has("appWindow")
      ? context.signals.appWindow
      : undefined,
    connectivity: capabilities.has("connectivity")
      ? context.signals.connectivity
      : undefined,
    storage: capabilities.has("storage")
      ? {
          read: (extensionId, key) =>
            peer.call(hostMethods.readStorage, { extensionId, key }),
          write: (extensionId, key, value) =>
            peer.call(hostMethods.writeStorage, { extensionId, key, value }),
          delete: (extensionId, key) =>
            peer.call(hostMethods.deleteStorage, { extensionId, key }),
          list: (extensionId) =>
            peer.call(hostMethods.listStorage, extensionId),
        }
      : undefined,
    notifications: capabilities.has("notifications")
      ? (request) => tell(hostMethods.notify, request)
      : undefined,
    conversationEvents: capabilities.has("conversationEvents")
      ? {
          publish: (event) => peer.call(hostMethods.publishEvent, event),
        }
      : undefined,
    logger: capabilities.has("logger")
      ? {
          debug: (message, metadata) => write("debug", message, metadata),
          info: (message, metadata) => write("info", message, metadata),
          warn: (message, metadata) => write("warn", message, metadata),
          error: (message, metadata) => write("error", message, metadata),
        }
      : undefined,
    ipc: capabilities.has("ipc") ? createTopics() : undefined,
    config: config ? createConfig(config) : undefined,
    oauth: oauth ? createOAuth(oauth) : undefined,
    dailyActivity: daily ? createDailyActivity(daily) : undefined,
  };

  function write(
    level: LogLine["level"],
    message: string,
    metadata?: Record<string, unknown>,
  ) {
    log({ level, message, metadata: metadata && loggable(metadata) });
  }

  /** A log call must not fail because of what it was given. */
  function loggable(metadata: Record<string, unknown>) {
    try {
      JSON.stringify(metadata);
      return metadata;
    } catch {
      return { details: describeValue(metadata).slice(0, 8_000) };
    }
  }

  function createTopics(): ExtensionHostEnvironment["ipc"] {
    const topics = new Map<string, Set<(payload: unknown) => void>>();
    peer.serve(extensionMethods.topicMessage, ({ topic, payload }) => {
      for (const listener of [...(topics.get(topic) ?? [])]) {
        try {
          listener(payload);
        } catch (error) {
          reportError(error);
        }
      }
    });
    return {
      publish: (topic, payload) =>
        peer.call(hostMethods.publishTopic, { topic, payload }),
      subscribe(topic, listener) {
        const listeners = topics.get(topic) ?? new Set();
        if (listeners.size === 0) tell(hostMethods.subscribeTopic, topic);
        listeners.add(listener);
        topics.set(topic, listeners);
        return () => {
          if (!listeners.delete(listener) || listeners.size > 0) return;
          topics.delete(topic);
          tell(hostMethods.unsubscribeTopic, topic);
        };
      },
    };
  }

  function createConfig(
    initial: NonNullable<HostDescription["config"]>,
  ): ExtensionHostEnvironment["config"] {
    const { signal, update } = mirror(initial, reportError);
    peer.serve(extensionMethods.configChanged, (next) =>
      update({ ...next, schema: initial.schema }),
    );
    return {
      getSchema: () => initial.schema,
      getValues: () => ({ ...signal.getSnapshot().values }),
      getStatus: () => signal.getSnapshot().status,
      isConfigured: () => signal.getSnapshot().status.isConfigured,
      subscribe: (listener: (values: ConfigValues) => void) =>
        signal.subscribe(({ values }) => listener({ ...values })),
      setValue: (key, value) =>
        peer.call(hostMethods.setConfigValue, { key, value }),
    };
  }

  function createOAuth(initial: OAuthState): ExtensionHostEnvironment["oauth"] {
    const { signal, update } = mirror(initial, reportError);
    peer.serve(extensionMethods.oauthChanged, update);
    return {
      getState: () => signal.getSnapshot(),
      isAuthenticated: () => signal.getSnapshot().isAuthenticated,
      subscribe: (listener) => signal.subscribe((state) => listener(state)),
      startFlow: () => peer.call(hostMethods.startSignIn, undefined),
      getAccessToken: () => peer.call(hostMethods.getAccessToken, undefined),
      disconnect: () => peer.call(hostMethods.signOut, undefined),
    };
  }

  function createDailyActivity(
    granted: NonNullable<HostDescription["daily"]>,
  ): HostDailyActivity {
    const summaries = granted.summaries
      ? mirror<readonly DailySummary[]>(granted.summaries, reportError)
      : undefined;
    const sky = granted.sky
      ? mirror<Sky | undefined>(granted.sky.value, reportError)
      : undefined;
    const receivers = new Set<(event: Milestone) => Promise<void>>();
    peer.serve(extensionMethods.dailySummariesChanged, (next) =>
      summaries?.update(next),
    );
    peer.serve(extensionMethods.dailySkyChanged, ({ value }) =>
      sky?.update(value),
    );
    peer.serve(extensionMethods.milestoneReached, async (event) => {
      await Promise.all([...receivers].map((receive) => receive(event)));
    });
    return {
      publish: granted.publish
        ? (summary) => tell(hostMethods.publishDailySummary, summary)
        : undefined,
      celebrate: granted.celebrate
        ? (event) => peer.call(hostMethods.celebrate, event)
        : undefined,
      onMilestone: granted.milestones
        ? (receive) => {
            receivers.add(receive);
            return () => {
              receivers.delete(receive);
            };
          }
        : undefined,
      summaries: summaries?.signal,
      sky: sky?.signal,
    };
  }
}
