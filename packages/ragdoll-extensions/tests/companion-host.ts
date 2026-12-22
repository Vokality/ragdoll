import {
  createHostContext,
  type ExtensionHostEnvironment,
  type HostDailyActivity,
  type RagdollExtension,
} from "@vokality/ragdoll-extensions";
import {
  dispatchSlotAction,
  serializeSlotState,
  hydrateSlotState,
  slotActionRequestSchema,
} from "@vokality/ragdoll-extensions/slots";

export function companionHost(activity: HostDailyActivity = {}) {
  const context = createHostContext((error) => {
    throw error;
  });
  const data = new Map<string, unknown>();
  const notifications: string[] = [];
  const scheduled = new Set<() => void>();
  const schedule = (callback: () => void) => {
    scheduled.add(callback);
    return callback;
  };
  const remove = (handle: unknown) => {
    for (const callback of scheduled)
      if (handle === callback) scheduled.delete(callback);
  };
  const host: ExtensionHostEnvironment = {
    capabilities: new Set([
      "storage",
      "logger",
      "notifications",
      "dailyActivity",
      "timers",
      "lifecycle",
      "power",
      "appWindow",
      "connectivity",
    ]),
    ...context.signals,
    dailyActivity: activity,
    notifications: (notice) => notifications.push(notice.title),
    storage: {
      read: async (_, key) => data.get(key),
      write: async (_, key, value) => {
        data.set(key, structuredClone(value));
      },
      delete: async (_, key) => {
        data.delete(key);
      },
      list: async () => [...data.keys()],
    },
    timers: {
      setTimeout: schedule,
      setInterval: schedule,
      clearInterval: remove,
      clearTimeout: remove,
    },
    logger: {
      info() {},
      debug() {},
      warn() {},
      error(message) {
        throw new Error(message);
      },
    },
  };
  async function start(extension: RagdollExtension) {
    const runtime = await extension.activate(host, {
      instanceId: "test",
      createdAt: 0,
    });
    const state = runtime.slots?.[0]?.state;
    if (!state) throw new Error("Missing companion");
    const readPanel = () => {
      const plain = structuredClone(serializeSlotState(state.getState()));
      const { panel } = hydrateSlotState(plain, (request) =>
        dispatchSlotAction(
          state.getState(),
          slotActionRequestSchema.parse(request),
        ),
      );
      return panel;
    };
    const scenePanel = () => {
      const panel = readPanel();
      if (panel.type !== "scene") throw new Error("Missing scene");
      return panel;
    };
    const panel = () => {
      const panel = readPanel();
      if (panel.type !== "list") throw new Error("Missing list");
      return panel;
    };
    const runTool = (name: string, args: Record<string, unknown>) => {
      const tool = runtime.tools?.find(
        ({ definition }) => definition.function.name === name,
      );
      if (!tool) throw new Error(`Missing tool ${name}`);
      return tool.handler(args, {
        extensionId: extension.manifest.id,
        signal: new AbortController().signal,
        reportProgress() {},
      });
    };
    return {
      panel,
      scenePanel,
      runTool,
      subscribe: state.subscribe,
      stop: runtime.dispose,
    };
  }
  return { start, context, scheduled, data, notifications };
}
