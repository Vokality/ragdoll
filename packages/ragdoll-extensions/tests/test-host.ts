import {
  createHostContext,
  type ConversationEventInput,
  type DailySummary,
  type ExtensionHostCapability,
  type ExtensionHostEnvironment,
  type HostTimersCapability,
  type Milestone,
  type NotificationRequest,
} from "@vokality/ragdoll-extensions";

/** The runtime's own timers, which `jest.useFakeTimers` controls. */
export const systemTimers: HostTimersCapability = {
  setTimeout: (callback, delayMs) => {
    const timer = setTimeout(callback, delayMs);
    return () => clearTimeout(timer);
  },
  setInterval: (callback, intervalMs) => {
    const timer = setInterval(callback, intervalMs);
    return () => clearInterval(timer);
  },
  clearTimeout: cancel,
  clearInterval: cancel,
};

function cancel(handle: unknown): void {
  if (typeof handle === "function") handle();
}

/** Timers that never run. */
const idleTimers: HostTimersCapability = {
  setTimeout: () => undefined,
  setInterval: () => undefined,
  clearTimeout: () => undefined,
  clearInterval: () => undefined,
};

/**
 * A host for extension tests. It has only the capabilities a test names. Each
 * works in memory and records what the extension did. `parts` replaces one, and
 * supplies those with no default: `scheduler`, `ipc`, `oauth` and `config`.
 */
export function createTestHost(
  capabilities: readonly ExtensionHostCapability[],
  parts: Omit<Partial<ExtensionHostEnvironment>, "capabilities"> = {},
) {
  const context = createHostContext((error) => {
    throw error;
  });
  const saved = new Map<string, unknown>();
  const reads: { extensionId: string; key: string }[] = [];
  const published: ConversationEventInput[] = [];
  const notifications: NotificationRequest[] = [];
  const milestones: Milestone[] = [];
  const errors: string[] = [];
  let summary: DailySummary | null = null;
  let writes = 0;
  let beforeWrite: (() => void | Promise<void>) | undefined;

  const available: Omit<ExtensionHostEnvironment, "capabilities"> = {
    ...context.signals,
    storage: {
      read: async (extensionId, key) => {
        reads.push({ extensionId, key });
        return structuredClone(saved.get(key));
      },
      write: async (_extensionId, key, value) => {
        writes += 1;
        await beforeWrite?.();
        // Lumen saves JSON, which drops what it cannot hold.
        saved.set(key, JSON.parse(JSON.stringify(value)));
      },
      delete: async (_extensionId, key) => {
        saved.delete(key);
      },
      list: async () => [...saved.keys()],
    },
    conversationEvents: {
      publish: async (event) => {
        published.push(event);
        return { eventId: `event-${published.length}` };
      },
    },
    notifications: (notification) => notifications.push(notification),
    dailyActivity: {
      publish: (value) => {
        summary = value;
      },
      celebrate: async (milestone) => {
        milestones.push(milestone);
      },
    },
    timers: idleTimers,
    logger: {
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: (message) => errors.push(message),
    },
    ...parts,
  };
  const granted = new Set(capabilities);
  const grant = <Part>(
    capability: ExtensionHostCapability,
    part: Part,
  ): Part | undefined => (granted.has(capability) ? part : undefined);
  const host: ExtensionHostEnvironment = {
    capabilities: granted,
    lifecycle: grant("lifecycle", available.lifecycle),
    appWindow: grant("appWindow", available.appWindow),
    power: grant("power", available.power),
    connectivity: grant("connectivity", available.connectivity),
    dailyActivity: grant("dailyActivity", available.dailyActivity),
    storage: grant("storage", available.storage),
    notifications: grant("notifications", available.notifications),
    conversationEvents: grant(
      "conversationEvents",
      available.conversationEvents,
    ),
    timers: grant("timers", available.timers),
    scheduler: grant("scheduler", available.scheduler),
    ipc: grant("ipc", available.ipc),
    logger: grant("logger", available.logger),
    oauth: grant("oauth", available.oauth),
    config: grant("config", available.config),
  };

  return {
    host,
    context,
    /** Saved values by key. Set one to start from it. */
    saved,
    reads,
    published,
    notifications,
    milestones,
    errors,
    summary: () => summary,
    writes: () => writes,
    /** Runs before each write. If it throws, nothing is saved. */
    onWrite: (step?: () => void | Promise<void>) => {
      beforeWrite = step;
    },
  };
}

/** For `onWrite`: every write fails until it is replaced. */
export function failWrites(message = "storage unavailable"): () => never {
  return () => {
    throw new Error(message);
  };
}
