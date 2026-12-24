import type {
  HostDailyActivity,
  HostTimersCapability,
  RagdollExtension,
} from "@vokality/ragdoll-extensions";
import {
  dispatchSlotAction,
  serializeSlotState,
  hydrateSlotState,
  slotActionRequestSchema,
} from "@vokality/ragdoll-extensions/slots";
import { createTestHost } from "./test-host.js";
import { toolContext } from "./tool-context.js";

/** Without `timers`, alarms are recorded in `scheduled` but never run. */
export function companionHost(
  activity: HostDailyActivity = {},
  timers?: HostTimersCapability,
) {
  const scheduled = new Set<() => void>();
  const schedule = (callback: () => void) => {
    scheduled.add(callback);
    return callback;
  };
  const remove = (handle: unknown) => {
    for (const callback of scheduled)
      if (handle === callback) scheduled.delete(callback);
  };
  const { host, context, saved, notifications } = createTestHost(
    [
      "storage",
      "logger",
      "notifications",
      "dailyActivity",
      "timers",
      "lifecycle",
      "power",
      "appWindow",
      "connectivity",
    ],
    {
      dailyActivity: activity,
      timers: timers ?? {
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
    },
  );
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
    const formPanel = () => {
      const panel = readPanel();
      if (panel.type !== "form") throw new Error("Missing form");
      return panel;
    };
    const panel = () => {
      const panel = readPanel();
      if (panel.type !== "list") throw new Error("Missing list");
      return panel;
    };
    const runTool = (
      name: string,
      args: Record<string, unknown>,
      options?: Parameters<typeof toolContext>[1],
    ) => {
      const tool = runtime.tools?.find(
        ({ definition }) => definition.function.name === name,
      );
      if (!tool) throw new Error(`Missing tool ${name}`);
      return tool.handler(args, toolContext(extension.manifest.id, options));
    };
    return {
      panel,
      formPanel,
      scenePanel,
      runTool,
      tools: runtime.tools ?? [],
      subscribe: state.subscribe,
      stop: runtime.dispose,
    };
  }
  return { start, context, scheduled, saved, notifications };
}
