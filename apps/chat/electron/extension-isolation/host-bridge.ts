import type {
  ExtensionHostEnvironment,
  HostContext,
  HostSignal,
} from "@vokality/ragdoll-extensions";
import type { ServiceLogger } from "../services/service-logger.js";
import {
  extensionMethods,
  hostMethods,
  type HostDescription,
} from "./protocol.js";
import { createRateLimit } from "../rate-limit.js";
import type { RpcMethod, RpcPeer } from "./rpc.js";

/** A garden that is slow to grow must not hold up the finished task. */
const MILESTONE_MS = 5_000;

export interface HostBridge {
  description: HostDescription;
  /** Stop following the app for an extension that has ended. */
  close(): void;
}

function granted<T>(capability: T | undefined, name: string): T {
  if (capability === undefined)
    throw new Error(`This extension was not given '${name}'.`);
  return capability;
}

/** Offers one extension's host environment to its process, and keeps it current. */
export function bridgeHost(
  peer: RpcPeer,
  extensionId: string,
  host: ExtensionHostEnvironment,
  logger: ServiceLogger,
): HostBridge {
  const label = `[${extensionId}]`;
  const stops = new Set<() => void>();
  const topics = new Map<string, () => void>();
  const tell = <Params>(method: RpcMethod<Params, unknown>, params: Params) =>
    void peer.call(method, params).catch((error: unknown) => {
      logger.warn(label, `Could not deliver '${method.name}'`, error);
    });

  // The chat keeps every event, and one can make Lumen reply with the user's AI key.
  // A person can review a card every few seconds. A loop runs out within a minute.
  const mayPublish = createRateLimit(60, 10_000);
  const mayNotify = createRateLimit(5, 30_000);
  // Signing in opens the user's browser.
  const maySignIn = createRateLimit(3, 60_000);
  // Settings and sign-ins are saved with the app's own data.
  const mayChangeSettings = createRateLimit(60, 1_000);

  peer.serve(hostMethods.log, ({ level, message, metadata }) => {
    if (metadata) logger[level](label, message, metadata);
    else logger[level](label, message);
  });

  peer.serve(hostMethods.readStorage, (request) =>
    granted(host.storage, "storage").read(request.extensionId, request.key),
  );
  peer.serve(hostMethods.writeStorage, (request) =>
    granted(host.storage, "storage").write(
      request.extensionId,
      request.key,
      request.value,
    ),
  );
  peer.serve(hostMethods.deleteStorage, (request) =>
    granted(host.storage, "storage").delete(request.extensionId, request.key),
  );
  peer.serve(hostMethods.listStorage, (owner) =>
    granted(host.storage, "storage").list(owner),
  );

  peer.serve(hostMethods.publishEvent, (event) => {
    const events = granted(host.conversationEvents, "conversationEvents");
    if (!mayPublish())
      throw new Error("This extension is adding too many events to the chat.");
    return events.publish(event);
  });
  peer.serve(hostMethods.notify, (request) => {
    const notify = granted(host.notifications, "notifications");
    if (!mayNotify())
      throw new Error("This extension is sending too many notifications.");
    notify(request);
  });

  function limitSettings(): void {
    if (!mayChangeSettings())
      throw new Error("This extension is changing its settings too often.");
  }
  peer.serve(hostMethods.setConfigValue, ({ key, value }) => {
    const config = granted(host.config, "config");
    limitSettings();
    return config.setValue(key, value);
  });
  peer.serve(hostMethods.startSignIn, () => {
    const oauth = granted(host.oauth, "oauth");
    if (!maySignIn())
      throw new Error(
        "This extension is opening the sign-in page too often. Try again in a minute.",
      );
    return oauth.startFlow();
  });
  peer.serve(hostMethods.getAccessToken, () =>
    granted(host.oauth, "oauth").getAccessToken(),
  );
  peer.serve(hostMethods.signOut, () => {
    const oauth = granted(host.oauth, "oauth");
    limitSettings();
    return oauth.disconnect();
  });

  peer.serve(hostMethods.publishTopic, async ({ topic, payload }) => {
    await granted(host.ipc, "ipc").publish(topic, payload);
  });
  peer.serve(hostMethods.subscribeTopic, (topic) => {
    const ipc = granted(host.ipc, "ipc");
    if (topics.has(topic)) return;
    topics.set(
      topic,
      ipc.subscribe(topic, (payload) =>
        tell(extensionMethods.topicMessage, { topic, payload }),
      ),
    );
  });
  peer.serve(hostMethods.unsubscribeTopic, (topic) => {
    topics.get(topic)?.();
    topics.delete(topic);
  });

  const daily = host.dailyActivity;
  peer.serve(hostMethods.publishDailySummary, (summary) =>
    granted(daily?.publish, "dailyActivity")(summary),
  );
  peer.serve(hostMethods.celebrate, (event) =>
    granted(daily?.celebrate, "dailyActivity")(event),
  );

  function follow<T>(
    signal: HostSignal<T> | undefined,
    patch: (value: T) => Partial<HostContext>,
  ): T | undefined {
    if (!signal) return undefined;
    stops.add(
      signal.subscribe((value) =>
        tell(extensionMethods.signalsChanged, patch(value)),
      ),
    );
    return signal.getSnapshot();
  }

  const { config, oauth, timers } = host;
  if (config)
    stops.add(
      config.subscribe((values) =>
        tell(extensionMethods.configChanged, {
          values,
          status: config.getStatus(),
        }),
      ),
    );
  if (oauth)
    stops.add(
      oauth.subscribe((state) => tell(extensionMethods.oauthChanged, state)),
    );
  if (timers?.onResume)
    stops.add(timers.onResume(() => tell(extensionMethods.resumed, undefined)));
  if (daily?.summaries)
    stops.add(
      daily.summaries.subscribe((summaries) =>
        tell(extensionMethods.dailySummariesChanged, summaries),
      ),
    );
  if (daily?.sky)
    stops.add(
      daily.sky.subscribe((value) =>
        tell(extensionMethods.dailySkyChanged, { value }),
      ),
    );
  if (daily?.onMilestone)
    stops.add(
      daily.onMilestone((event) =>
        peer.call(extensionMethods.milestoneReached, event, {
          timeoutMs: MILESTONE_MS,
        }),
      ),
    );

  return {
    description: {
      capabilities: [...host.capabilities],
      signals: {
        lifecycle: follow(host.lifecycle, (lifecycle) => ({ lifecycle })),
        power: follow(host.power, (power) => ({ power })),
        appWindow: follow(host.appWindow, (appWindow) => ({ appWindow })),
        connectivity: follow(host.connectivity, (connectivity) => ({
          connectivity,
        })),
      },
      config: config && {
        schema: config.getSchema(),
        values: config.getValues(),
        status: config.getStatus(),
      },
      oauth: oauth?.getState(),
      daily: daily && {
        publish: daily.publish !== undefined,
        celebrate: daily.celebrate !== undefined,
        milestones: daily.onMilestone !== undefined,
        summaries: daily.summaries?.getSnapshot(),
        sky: daily.sky && { value: daily.sky.getSnapshot() },
      },
    },
    close() {
      for (const stop of [...stops, ...topics.values()]) {
        try {
          stop();
        } catch (error) {
          logger.warn(label, "Could not stop following the app", error);
        }
      }
      stops.clear();
      topics.clear();
    },
  };
}
