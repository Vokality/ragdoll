import { describe, expect, it } from "bun:test";
import {
  createRegistry,
  type ExtensionHostCapability,
} from "@vokality/ragdoll-extensions";
import {
  createExtensionPackageDescriptor,
  parseExtensionPackageJson,
} from "@vokality/ragdoll-extensions/loader";
import packageJson from "../package.json" with { type: "json" };
import { createExtension } from "./index.js";
import {
  createTestHost,
  failWrites,
} from "../../ragdoll-extensions/tests/test-host.js";
import { toolContext } from "../../ragdoll-extensions/tests/tool-context.js";

const REQUIRED_CAPABILITIES: ExtensionHostCapability[] = [
  "storage",
  "logger",
  "timers",
];
const OPTIONAL_CAPABILITIES: ExtensionHostCapability[] = [
  "dailyActivity",
  "lifecycle",
  "notifications",
];

describe("Tasks package boundaries", () => {
  it("rejects corrupt stored state before exposing task tools", async () => {
    const { host, saved, writes } = createTestHost(REQUIRED_CAPABILITIES);
    saved.set("state", {
      tasks: [{ id: "bad" }],
      activeTaskId: "missing",
      isExpanded: false,
    });
    await expect(
      createExtension().activate(host, {
        instanceId: "tasks-test",
        createdAt: 0,
      }),
    ).rejects.toThrow();
    expect(writes()).toBe(0);
  });

  it("publishes its required host capabilities in package and runtime manifests", () => {
    const descriptor = createExtensionPackageDescriptor(
      parseExtensionPackageJson(JSON.stringify(packageJson)),
    );

    expect(descriptor?.requiredCapabilities).toEqual(REQUIRED_CAPABILITIES);
    expect(createExtension().manifest.requiredCapabilities).toEqual(
      REQUIRED_CAPABILITIES,
    );
    expect(descriptor?.optionalCapabilities).toEqual(OPTIONAL_CAPABILITIES);
    expect(createExtension().manifest.optionalCapabilities).toEqual(
      OPTIONAL_CAPABILITIES,
    );
  });

  it("loads its initial state from required host storage", async () => {
    const { host, reads } = createTestHost(REQUIRED_CAPABILITIES);
    const registry = createRegistry({
      now: Date.now,
      onListenerError: () => undefined,
    });

    await registry.register(createExtension(), { host });

    expect(reads).toEqual([{ extensionId: "tasks", key: "state" }]);
    await registry.destroy();
  });

  it("rolls a mutation back when required storage rejects the commit", async () => {
    const { host, onWrite } = createTestHost(REQUIRED_CAPABILITIES);
    onWrite(failWrites());
    const runtime = await createExtension().activate(host, {
      instanceId: "tasks-test",
      createdAt: 0,
    });
    const add = runtime.tools?.find(
      (tool) => tool.definition.function.name === "addTask",
    );
    const list = runtime.tools?.find(
      (tool) => tool.definition.function.name === "listTasks",
    );
    if (!add || !list) throw new Error("Task tools were not registered");

    await expect(
      add.handler({ text: "Must persist" }, toolContext("tasks")),
    ).rejects.toThrow("storage unavailable");
    expect(await list.handler({}, toolContext("tasks"))).toMatchObject({
      success: true,
      data: { tasks: [] },
    });
    await runtime.dispose?.();
  });
});

it("isolates overlapping writes, failed focus and active removal across reload", async () => {
  const gate = Promise.withResolvers<void>();
  const test = createTestHost(REQUIRED_CAPABILITIES);
  const { host, writes } = test;
  const saved = () => test.saved.get("state");
  test.onWrite(async () => {
    const n = writes();
    if (n === 1) await gate.promise;
    if (n === 1 || n === 3) throw new Error("disk full");
  });
  const r = createRegistry({ now: Date.now, onListenerError: console.error });
  await r.register(createExtension(), { host });
  try {
    const a = r.executeTool("addTask", { text: "A" });
    const b = r.executeTool("addTask", { text: "B" });
    expect(r.getSlot("tasks.main")?.slot.state.getState().panel).toMatchObject({
      sections: [],
    });
    gate.resolve();
    expect((await a).success).toBe(false);
    expect((await b).success).toBe(true);
    expect(saved()).toMatchObject({ tasks: [{ text: "B", status: "todo" }] });
    const panel = r.getSlot("tasks.main")?.slot.state.getState().panel;
    const item =
      panel?.type === "list" ? panel.sections?.[0]?.items[0] : undefined;
    if (!item) throw new Error("missing task");
    const taskId = item.id;
    expect((await r.executeTool("setActiveTask", { taskId })).success).toBe(
      false,
    );
    expect((await r.executeTool("listTasks", {})).data).toEqual(saved());
    expect((await r.executeTool("setActiveTask", { taskId })).success).toBe(
      true,
    );
    await r.executeTool("removeTask", { taskId });
    expect(saved()).toMatchObject({ tasks: [], activeTaskId: null });
    await r.unregister("tasks");
    await r.register(createExtension(), { host });
    expect((await r.executeTool("listTasks", {})).data).toEqual(saved());
  } finally {
    await r.destroy();
  }
});

it("offers open tasks first as references and names a task before removing it", async () => {
  const registry = createRegistry({
    now: Date.now,
    onListenerError: () => undefined,
  });
  await registry.register(createExtension(), {
    host: createTestHost(REQUIRED_CAPABILITIES).host,
  });
  await registry.executeTool("addTask", {
    text: "Book flights",
    status: "done",
  });
  await registry.executeTool("addTask", { text: "Pack bags" });
  const [{ provider } = { provider: undefined }] =
    registry.getReferenceProviders();
  const { signal } = new AbortController();
  const found = await provider?.search("", signal);
  expect(found).toMatchObject([
    { title: "Pack bags", detail: "To do" },
    { title: "Book flights", detail: "Done" },
  ]);
  const taskId = found?.[0]?.id ?? "";
  expect(await provider?.read(taskId, signal)).toMatchObject({
    title: "Pack bags",
    text: expect.stringContaining("Status: To do"),
  });
  expect(await registry.getToolConfirmation("removeTask", { taskId })).toBe(
    "Remove the task “Pack bags”?",
  );
  for (const name of ["removeTask", "clearCompletedTasks", "clearAllTasks"])
    expect(registry.getToolOwner(name)?.effect).toBe("destructive");

  // Clearing takes one click, so it can be undone until the list changes.
  const card = () => {
    const panel = registry.getSlots()[0]?.slot.state.getState().panel;
    if (panel?.type !== "list") throw new Error("Expected the task list");
    return panel;
  };
  const clear = () =>
    card()
      .sections?.find(({ id }) => id === "completed")
      ?.actions?.[0]?.onClick();
  await clear();
  expect(card().status?.label).toBe("Cleared 1 completed task");
  expect(card().sections?.some(({ id }) => id === "completed")).toBe(false);
  await card().actions?.[0]?.onClick();
  expect(
    card().sections?.find(({ id }) => id === "completed")?.items,
  ).toMatchObject([{ label: "Book flights", checked: true }]);
  expect(card().actions).toBeUndefined();
  await clear();
  await registry.executeTool("addTask", { text: "Buy a map" });
  expect(card().actions).toBeUndefined();
  await registry.destroy();
});
