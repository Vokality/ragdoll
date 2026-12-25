import { describe, expect, it } from "bun:test";
import { z } from "zod";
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

    expect(await registry.validateTool("fragile", {})).toEqual({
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
    expect(
      await registry.getToolConfirmation("import_notes", { count: 3 }),
    ).toBe("Replace 3 notes?");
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

describe("ExtensionRegistry protection from extension code", () => {
  const never = () => new Promise<never>(() => {});
  const quick = {
    ...registryDependencies,
    deadlines: { activateMs: 20, cleanupMs: 20, toolMs: 20, stoppedToolMs: 20 },
  };

  it("replaces an extension that takes too long to stop, and reports it", async () => {
    const errors: unknown[] = [];
    const registry = createRegistry({
      ...quick,
      onListenerError: (error) => errors.push(error),
    });
    await registry.register(
      extension("clock", { tools: [tool("original")], dispose: never }),
      { host },
    );
    await registry.register(
      extension("clock", { tools: [tool("replacement")] }),
      { host, replace: true },
    );
    expect(registry.hasTool("replacement")).toBe(true);
    expect(registry.hasTool("original")).toBe(false);
    expect(String(errors)).toContain("took too long to stop");
    await registry.destroy();
  });

  it("gives up on an activation that never settles and disposes a late one", async () => {
    const registry = createRegistry(quick);
    await expect(
      registry.register(
        { ...extension("hung", {}), activate: never },
        { host },
      ),
    ).rejects.toThrow("took too long to start");

    const gate = Promise.withResolvers<void>();
    const disposed = Promise.withResolvers<void>();
    await expect(
      registry.register(
        {
          ...extension("late", {}),
          activate: async () => {
            await gate.promise;
            return { tools: [tool("lateTool")], dispose: disposed.resolve };
          },
        },
        { host },
      ),
    ).rejects.toThrow("took too long to start");
    gate.resolve();
    await disposed.promise;
    expect(registry.hasTool("lateTool")).toBe(false);
  });

  it("finishes shutting down when extensions never stop", async () => {
    const registry = createRegistry(quick);
    let healthy = false;
    await registry.register(
      extension("stuck", { tools: [tool("stuckTool")], dispose: never }),
      { host },
    );
    await registry.register(
      extension("healthy", {
        tools: [tool("healthyTool")],
        dispose: () => {
          healthy = true;
        },
      }),
      { host },
    );
    await expect(registry.destroy()).rejects.toThrow("took too long to stop");
    expect(healthy).toBe(true);
    expect(registry.getExtensionIds()).toEqual([]);
  });

  it("ends a tool call that stops responding, but not one that reports progress", async () => {
    const registry = createRegistry(quick);
    let signal: AbortSignal | undefined;
    await registry.register(
      extension("slow", {
        tools: [
          {
            ...tool("silent"),
            handler: (_args, context) => {
              signal = context.signal;
              return never();
            },
          },
          {
            ...tool("steady"),
            handler: async (_args, context) => {
              for (let current = 1; current <= 4; current += 1) {
                await Bun.sleep(10);
                context.reportProgress({ current, total: 4 });
              }
              return { success: true };
            },
          },
        ],
      }),
      { host },
    );
    expect(await registry.executeTool("silent", {})).toMatchObject({
      success: false,
      error: expect.stringContaining("stopped responding"),
    });
    expect(signal?.aborted).toBe(true);
    expect(await registry.executeTool("steady", {})).toEqual({ success: true });
  });

  it("returns soon after Stop, keeping a result the tool still delivers", async () => {
    const registry = createRegistry({
      ...quick,
      deadlines: { ...quick.deadlines, toolMs: 60_000 },
    });
    await registry.register(
      extension("stoppable", {
        tools: [
          { ...tool("deaf"), handler: never },
          {
            ...tool("polite"),
            handler: async (_args, { signal }) => {
              await new Promise((resolve) =>
                signal.addEventListener("abort", resolve, { once: true }),
              );
              return { success: false, error: "Cancelled cleanly" };
            },
          },
        ],
      }),
      { host },
    );
    const run = (name: string) => {
      const abort = new AbortController();
      const result = registry.executeTool(name, {}, { signal: abort.signal });
      setTimeout(() => abort.abort(), 1);
      return result;
    };
    expect(await run("deaf")).toMatchObject({
      success: false,
      error: expect.stringContaining("It may still finish"),
    });
    expect(await run("polite")).toEqual({
      success: false,
      error: "Cancelled cleanly",
    });
  });

  it("refuses tool definitions that would break every model request", async () => {
    const registry = createRegistry({
      ...registryDependencies,
      isReservedToolName: (name) => name.startsWith("host_"),
    });
    const withDefinition = (id: string, name: string, parameters: unknown) =>
      registry.register(
        extension(id, {
          tools: [
            {
              ...tool("unused"),
              definition: JSON.parse(
                JSON.stringify({
                  type: "function",
                  function: { name, description: "Probe", parameters },
                }),
              ),
            },
          ],
        }),
        { host },
      );
    const empty = { type: "object", properties: {} };
    await expect(withDefinition("a", "has spaces!", empty)).rejects.toThrow(
      "invalid definition",
    );
    await expect(
      withDefinition("b", "bad_schema", { type: "nonsense" }),
    ).rejects.toThrow("invalid definition");
    await expect(
      withDefinition("c", "bare_array", {
        type: "object",
        properties: { ids: { type: "array" } },
      }),
    ).rejects.toThrow("Arrays must describe their items");
    await expect(withDefinition("d", "host_open", empty)).rejects.toThrow(
      "reserved by the app",
    );
    expect(registry.getAllTools()).toEqual([]);

    // Anything else a schema library writes is for the provider to read.
    await withDefinition(
      "e",
      "from_library",
      z.toJSONSchema(
        z.object({
          note: z.string().nullable(),
          labels: z.record(z.string(), z.string()),
          extra: z.unknown(),
          shape: z.discriminatedUnion("type", [
            z.object({ type: z.literal("circle"), radius: z.number() }),
            z.object({ type: z.literal("array"), items: z.array(z.string()) }),
          ]),
        }),
      ),
    );
    await withDefinition("f", "optional_value", {
      type: "object",
      properties: { due: { type: ["string", "null"] }, kind: { enum: ["a"] } },
      required: ["due"],
    });
    expect(registry.getAllTools()).toHaveLength(2);
  });

  it("reports a tool whose answer is not a result", async () => {
    const registry = createRegistry(registryDependencies);
    await registry.register(
      extension("broken", {
        tools: [
          { ...tool("empty"), handler: async () => JSON.parse("null") },
          {
            ...tool("badQuestion"),
            handler: async () =>
              JSON.parse(
                `{"success":false,"inputRequired":{"message":"Which size?","fields":{"size":{"type":"string","title":"Size"}}}}`,
              ),
          },
          {
            ...tool("silentQuestion"),
            confirmation: () => {
              throw new Error("no wording");
            },
          },
        ],
      }),
      { host },
    );
    expect(await registry.executeTool("empty", {})).toEqual({
      success: false,
      error: expect.stringContaining(
        "Tool 'empty' returned an unreadable result",
      ),
    });
    expect(await registry.executeTool("badQuestion", {})).toEqual({
      success: false,
      error: expect.stringContaining("inputRequired.fields.size.label"),
    });
    expect(
      await registry.getToolConfirmation("silentQuestion", {}),
    ).toBeUndefined();
  });

  it("keeps finished work a success when a detail of its answer is unusable", async () => {
    const registry = createRegistry(registryDependencies);
    const answers = {
      bareView: { success: true, data: 1, view: { id: "dashboard" } },
      noError: { success: true, data: 1, error: null, inputRequired: null },
      badView: { success: true, data: 1, view: "dashboard" },
      webError: { success: false, error: { status: 404, message: "Gone" } },
    };
    await registry.register(
      extension("javascript", {
        tools: Object.entries(answers).map(([name, answer]) => ({
          ...tool(name),
          handler: async () => JSON.parse(JSON.stringify(answer)),
        })),
      }),
      { host },
    );
    expect(await registry.executeTool("bareView", {})).toEqual({
      success: true,
      data: 1,
      view: { id: "dashboard", params: null },
    });
    for (const name of ["noError", "badView"])
      expect(await registry.executeTool(name, {})).toEqual({
        success: true,
        data: 1,
      });
    expect(await registry.executeTool("webError", {})).toEqual({
      success: false,
      error: '{"status":404,"message":"Gone"}',
    });
  });

  it("shows a long approval question whole", async () => {
    const registry = createRegistry(registryDependencies);
    const question = `Remove the task “${"a".repeat(600)}”?`;
    await registry.register(
      extension("tasks", {
        tools: [{ ...tool("removeTask"), confirmation: () => question }],
      }),
      { host },
    );
    expect(await registry.getToolConfirmation("removeTask", {})).toBe(question);
  });

  it("aborts active tool calls when an extension unregisters or registry destroys", async () => {
    const registry = createRegistry(registryDependencies);
    const started = Promise.withResolvers<void>();
    const aborted = Promise.withResolvers<void>();
    await registry.register(
      extension("long-tool", {
        tools: [
          {
            ...tool("wait_forever"),
            handler: (_args, ctx) =>
              new Promise((resolve) => {
                started.resolve();
                ctx.signal.addEventListener("abort", () => {
                  aborted.resolve();
                  resolve({ success: false, error: "aborted" });
                });
              }),
          },
        ],
      }),
      { host },
    );

    const running = registry.executeTool("wait_forever", {});
    await started.promise;
    await registry.unregister("long-tool");
    await aborted.promise;
    const outcome = await running;
    expect(outcome.success).toBe(false);
  });

  it("waits for an in-flight external unregister before committing a replacement", async () => {
    const registry = createRegistry(registryDependencies);
    const order: string[] = [];
    const releaseOld = Promise.withResolvers<void>();
    const oldDisposing = Promise.withResolvers<void>();

    await registry.register(
      extension("swap", {
        tools: [tool("swap_tool")],
        dispose: async () => {
          order.push("old:dispose-start");
          oldDisposing.resolve();
          await releaseOld.promise;
          order.push("old:dispose-end");
        },
      }),
      { host },
    );

    const unregistering = registry.unregister("swap");
    await oldDisposing.promise;
    const replacing = registry.register(
      extension("swap", { tools: [tool("swap_tool")] }),
      { host, replace: true },
    );

    await Bun.sleep(10);
    expect(registry.has("swap")).toBe(false);
    releaseOld.resolve();
    await Promise.all([unregistering, replacing]);
    expect(order).toEqual(["old:dispose-start", "old:dispose-end"]);
    expect(registry.has("swap")).toBe(true);
    await registry.destroy();
  });

  it("strips undeclared non-signal host capabilities before activation", async () => {
    const registry = createRegistry(registryDependencies);
    let seenHost: ExtensionHostEnvironment | undefined;
    const fullHost: ExtensionHostEnvironment = {
      capabilities: new Set(["storage", "logger"]),
      storage: {
        read: async () => undefined,
        write: async () => undefined,
        delete: async () => undefined,
        list: async () => [],
      },
      logger: {
        debug: () => undefined,
        info: () => undefined,
        warn: () => undefined,
        error: () => undefined,
      },
    };
    await registry.register(
      {
        manifest: {
          id: "minimal",
          name: "minimal",
          version: "1.0.0",
          requiredCapabilities: ["logger"],
          optionalCapabilities: [],
        },
        activate: (scopedHost) => {
          seenHost = scopedHost;
          return { tools: [tool("minimal_tool")] };
        },
      },
      { host: fullHost },
    );
    expect(seenHost?.logger).toBeDefined();
    expect(seenHost?.storage).toBeUndefined();
    expect(seenHost?.capabilities.has("storage")).toBe(false);
    await registry.destroy();
  });
});
