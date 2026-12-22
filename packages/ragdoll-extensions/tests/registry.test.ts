import { describe, expect, it } from "bun:test";
import { createExtension } from "../src/create-extension.js";
import { createSlotState, type PanelProgress } from "../src/slots.js";
import { createRegistry } from "../src/registry.js";
import type {
  ExtensionHostEnvironment,
  ExtensionRuntimeContribution,
  RagdollExtension,
  ToolExecutionContext,
} from "../src/types.js";

const host: ExtensionHostEnvironment = {
  capabilities: new Set(),
};
const registryDependencies = {
  now: Date.now,
  onListenerError: () => undefined,
};

function tool(name: string) {
  return {
    definition: {
      type: "function" as const,
      function: {
        name,
        description: name,
        parameters: { type: "object" as const, properties: {} },
      },
    },
    handler: () => ({ success: true }),
  };
}

function extension(
  id: string,
  contribution: ExtensionRuntimeContribution,
): RagdollExtension {
  return {
    manifest: {
      id,
      name: id,
      version: "1.0.0",
      requiredCapabilities: [],
      optionalCapabilities: [],
    },
    activate: () => contribution,
  };
}

describe("ExtensionRegistry lifecycle", () => {
  it("resolves static activity against the tool owner's slots without exposing it to models", async () => {
    const registry = createRegistry(registryDependencies);
    const state = createSlotState(
      {
        badge: null,
        visible: true,
        panel: { type: "list", title: "Forecast" },
      },
      registryDependencies.onListenerError,
    );
    const forecast = {
      ...tool("forecast"),
      activity: { label: "Checking forecasts", slotId: "week" },
    };
    await registry.register(
      extension("weather", {
        tools: [
          forecast,
          tool("default"),
          { ...tool("private"), activity: false },
        ],
        slots: [
          { id: "today", label: "Today", icon: "star", state, priority: 0 },
          { id: "week", label: "Week", icon: "calendar", state, priority: 1 },
        ],
      }),
      { host },
    );
    expect(registry.getToolActivity("forecast")).toEqual({
      label: "Checking forecasts",
      icon: "calendar",
    });
    expect(registry.getToolActivity("default")).toEqual({
      label: "Using weather",
      icon: "star",
    });
    expect(registry.getToolActivity("private")).toBeUndefined();
    expect(registry.getAllTools()[0]).not.toHaveProperty("activity");
    await expect(
      registry.register(
        extension("other", {
          tools: [{ ...tool("spoof"), activity: forecast.activity }],
        }),
        { host },
      ),
    ).rejects.toThrow("does not own");
    await registry.register(extension("headless", { tools: [tool("read")] }), {
      host,
    });
    expect(registry.getToolActivity("read")).toEqual({
      label: "Using headless",
      icon: "star",
    });
    await registry.unregister("weather");
    expect(registry.getToolActivity("forecast")).toBeUndefined();
    await registry.destroy();
  });

  it("disposes a createExtension runtime exactly once", async () => {
    let disposeCount = 0;
    const registry = createRegistry(registryDependencies);
    const instance = createExtension({
      id: "lifecycle",
      name: "Lifecycle",
      version: "1.0.0",
      createRuntime: () => ({
        tools: [tool("lifecycleTool")],
        dispose: () => {
          disposeCount += 1;
        },
      }),
    });

    await registry.register(instance, { host });
    await registry.unregister("lifecycle");

    expect(disposeCount).toBe(1);
  });

  it("cleans up an activated contribution when registration fails", async () => {
    let disposeCount = 0;
    let deactivateCount = 0;
    const registry = createRegistry(registryDependencies);
    await registry.register(
      extension("owner", { tools: [tool("sharedTool")] }),
      { host },
    );

    const conflicting: RagdollExtension = {
      manifest: {
        id: "conflict",
        name: "Conflict",
        version: "1.0.0",
        requiredCapabilities: [],
        optionalCapabilities: [],
      },
      activate: () => ({
        tools: [tool("sharedTool")],
        dispose: () => {
          disposeCount += 1;
        },
      }),
      deactivate: () => {
        deactivateCount += 1;
      },
    };

    await expect(registry.register(conflicting, { host })).rejects.toThrow(
      "conflicts",
    );
    expect(disposeCount).toBe(1);
    expect(deactivateCount).toBe(1);
    expect(registry.has("conflict")).toBe(false);
    expect(registry.hasTool("sharedTool")).toBe(true);
  });

  it("cleans every extension when one destroy hook fails", async () => {
    const registry = createRegistry(registryDependencies);
    await registry.register(
      extension("broken-cleanup", {
        tools: [tool("brokenTool")],
        dispose: () => {
          throw new Error("cleanup failed");
        },
      }),
      { host },
    );
    await registry.register(
      extension("healthy-cleanup", { tools: [tool("healthyTool")] }),
      {
        host,
      },
    );

    await expect(registry.destroy()).rejects.toThrow("cleanup failed");
    expect(registry.getExtensionIds()).toEqual([]);
    expect(registry.getAllTools()).toEqual([]);
    expect(registry.getStats().listenerCount).toBe(0);
  });
});

describe("ExtensionRegistry capability integrity", () => {
  it("rejects duplicate capabilities within one contribution", async () => {
    const registry = createRegistry(registryDependencies);
    const duplicate = extension("duplicate", {
      tools: [tool("same"), tool("same")],
    });

    await expect(registry.register(duplicate, { host })).rejects.toThrow(
      "duplicate",
    );
    expect(registry.has("duplicate")).toBe(false);
    expect(registry.hasTool("same")).toBe(false);
  });

  it("rejects slot conflicts without overwriting the owner", async () => {
    const registry = createRegistry(registryDependencies);
    const state = {
      getState: () => ({
        badge: null,
        visible: true,
        panel: { type: "list" as const, title: "Panel", items: [] },
      }),
      subscribe: () => () => {},
    };
    await registry.register(
      extension("first", {
        slots: [
          {
            id: "shared.slot",
            label: "First",
            icon: "star",
            priority: 0,
            state,
          },
        ],
      }),
      { host },
    );

    await expect(
      registry.register(
        extension("second", {
          slots: [
            {
              id: "shared.slot",
              label: "Second",
              icon: "star",
              priority: 0,
              state,
            },
          ],
        }),
        { host },
      ),
    ).rejects.toThrow("conflicts");

    expect(registry.getSlot("shared.slot")?.extensionId).toBe("first");
    expect(registry.has("second")).toBe(false);
  });

  it("turns validator exceptions into failed validation and execution results", async () => {
    const registry = createRegistry(registryDependencies);
    await registry.register(
      extension("validator", {
        tools: [
          {
            ...tool("fragile"),
            validate: () => {
              throw new Error("validator crashed");
            },
          },
        ],
      }),
      { host },
    );

    expect(registry.validateTool("fragile", {})).toEqual({
      valid: false,
      error: "validator crashed",
    });
    expect(await registry.executeTool("fragile", {})).toEqual({
      success: false,
      error: "validator crashed",
    });
  });

  it("gives handlers the caller's stop signal, progress reporter and saved answer", async () => {
    const registry = createRegistry(registryDependencies);
    const abort = new AbortController();
    const progress: PanelProgress[] = [];
    let received: ToolExecutionContext | undefined;
    await registry.register(
      extension("import", {
        tools: [
          {
            ...tool("import_notes"),
            effect: "destructive",
            confirmation: ({ count }) => `Replace ${String(count)} notes?`,
            handler: (_args, context) => {
              received = context;
              context.reportProgress({ current: 1, total: 4 });
              return { success: true };
            },
          },
          tool("plain"),
        ],
      }),
      { host },
    );

    await registry.executeTool(
      "import_notes",
      {},
      {
        signal: abort.signal,
        reportProgress: (value) => progress.push(value),
        input: { values: { folder: "Work" }, state: { page: 2 } },
      },
    );
    expect(received?.extensionId).toBe("import");
    expect(received?.input).toEqual({
      values: { folder: "Work" },
      state: { page: 2 },
    });
    expect(progress).toEqual([{ current: 1, total: 4 }]);
    abort.abort();
    expect(received?.signal.aborted).toBe(true);

    expect(registry.getToolOwner("import_notes")).toEqual({
      extensionId: "import",
      extensionName: "import",
      effect: "destructive",
    });
    expect(registry.getToolOwner("plain")?.effect).toBe("write");
    expect(registry.getToolConfirmation("import_notes", { count: 3 })).toBe(
      "Replace 3 notes?",
    );
  });

  it("scopes views and reference providers to their extension and removes them with it", async () => {
    const registry = createRegistry(registryDependencies);
    const view = {
      id: "item",
      label: "Item",
      icon: "star" as const,
      open: () => null,
    };
    const provider = {
      id: "items",
      label: "Items",
      icon: "star" as const,
      search: () => [{ id: "1", title: "First" }],
      read: () => null,
    };
    await registry.register(
      extension("first", { views: [view], references: [provider] }),
      { host },
    );
    await registry.register(
      extension("second", { views: [view], references: [provider] }),
      { host },
    );
    expect(registry.getView("first", "item")?.extensionId).toBe("first");
    expect(registry.getView("first", "missing")).toBeUndefined();
    expect(
      registry.getReferenceProviders().map(({ extensionId }) => extensionId),
    ).toEqual(["first", "second"]);

    await registry.unregister("first");
    expect(registry.getView("first", "item")).toBeUndefined();
    expect(registry.getReferenceProviders()).toHaveLength(1);

    await expect(
      registry.register(extension("twice", { views: [view, view] }), { host }),
    ).rejects.toThrow("duplicate view");
  });

  it("rejects a host that advertises a capability without implementing it", async () => {
    const registry = createRegistry(registryDependencies);
    await expect(
      registry.register(
        {
          ...extension("needs-storage", { tools: [tool("stored")] }),
          manifest: {
            id: "needs-storage",
            name: "needs-storage",
            version: "1.0.0",
            requiredCapabilities: ["storage"],
            optionalCapabilities: [],
          },
        },
        {
          host: { capabilities: new Set(["storage"]) },
        },
      ),
    ).rejects.toThrow("without an implementation");
  });
});

describe("ExtensionRegistry concurrent registration", () => {
  it("reserves an ID before activation and disposes only the accepted runtime", async () => {
    const registry = createRegistry(registryDependencies);
    const gate = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    let activations = 0;
    let disposals = 0;
    const instance: RagdollExtension = {
      ...extension("pending", {}),
      activate: async () => {
        activations++;
        started.resolve();
        await gate.promise;
        return {
          tools: [tool("pendingTool")],
          dispose: () => {
            disposals++;
          },
        };
      },
    };
    const first = registry.register(instance, { host });
    await started.promise;
    await expect(registry.register(instance, { host })).rejects.toThrow(
      "already in progress",
    );
    gate.resolve();
    await first;
    expect(activations).toBe(1);
    await registry.destroy();
    expect(disposals).toBe(1);
  });

  it("waits for pending activation cleanup during destruction", async () => {
    const registry = createRegistry(registryDependencies);
    const gate = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    let disposed = false;
    const pending = registry.register(
      {
        ...extension("pending", {}),
        activate: async () => {
          started.resolve();
          await gate.promise;
          return {
            tools: [tool("pendingTool")],
            dispose: () => {
              disposed = true;
            },
          };
        },
      },
      { host },
    );
    const outcome = pending.then(
      () => null,
      (error: unknown) => error,
    );
    await started.promise;
    let destroyed = false;
    const destruction = registry.destroy().then(() => {
      destroyed = true;
    });
    await expect(
      registry.register(extension("late", { tools: [tool("lateTool")] }), {
        host,
      }),
    ).rejects.toThrow("destroyed");
    expect(destroyed).toBe(false);
    gate.resolve();
    await destruction;
    expect(await outcome).toBeInstanceOf(Error);
    expect(String(await outcome)).toContain("destroyed");
    expect(disposed).toBe(true);
    expect(registry.getAllTools()).toEqual([]);
  });

  it("allows registered listeners to await another registration", async () => {
    const registry = createRegistry(registryDependencies);
    registry.on("extension:registered", async (event) => {
      if (event.extensionId === "first") {
        await registry.register(
          extension("second", { tools: [tool("secondTool")] }),
          { host },
        );
      }
    });
    await registry.register(
      extension("first", { tools: [tool("firstTool")] }),
      { host },
    );
    expect(registry.getExtensionIds()).toEqual(["first", "second"]);
    await registry.destroy();
  });

  it("rechecks capability ownership after replacement cleanup yields", async () => {
    const registry = createRegistry(registryDependencies);
    const gate = Promise.withResolvers<void>();
    const disposing = Promise.withResolvers<void>();
    await registry.register(
      extension("original", {
        tools: [tool("shared")],
        dispose: async () => {
          disposing.resolve();
          await gate.promise;
        },
      }),
      { host },
    );
    let replacementDisposals = 0;
    const replacing = registry.register(
      extension("original", {
        tools: [tool("shared")],
        dispose: () => {
          replacementDisposals++;
        },
      }),
      { host, replace: true },
    );
    const outcome = replacing.then(
      () => null,
      (error: unknown) => error,
    );
    await disposing.promise;
    await registry.register(
      extension("competitor", { tools: [tool("shared")] }),
      { host },
    );
    gate.resolve();
    expect(await outcome).toBeInstanceOf(Error);
    expect(String(await outcome)).toContain("conflicts");
    expect(registry.has("original")).toBe(false);
    expect(registry.has("competitor")).toBe(true);
    expect(registry.hasTool("shared")).toBe(true);
    expect(replacementDisposals).toBe(1);
    await registry.destroy();
  });
});

it("reports pending activation cleanup failures during destruction and still cleans registered runtimes", async () => {
  const registry = createRegistry(registryDependencies);
  const started = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  let healthyDisposed = false;
  await registry.register(
    extension("healthy", {
      tools: [tool("healthy")],
      dispose: () => {
        healthyDisposed = true;
      },
    }),
    { host },
  );
  const cleanupError = new Error("Pending runtime cleanup failed");
  const pending = registry.register(
    {
      ...extension("pending", {}),
      activate: async () => {
        started.resolve();
        await gate.promise;
        return {
          tools: [tool("pending")],
          dispose: () => {
            throw cleanupError;
          },
        };
      },
    },
    { host },
  );
  const registrationOutcome = pending.then(
    () => null,
    (error: unknown) => error,
  );
  await started.promise;
  const destruction = registry.destroy();
  const destructionOutcome = destruction.then(
    () => null,
    (error: unknown) => error,
  );
  gate.resolve();
  expect(await destructionOutcome).toBe(cleanupError);
  expect(await registrationOutcome).toBeInstanceOf(AggregateError);
  expect(healthyDisposed).toBe(true);
  expect(registry.getAllTools()).toEqual([]);
});
