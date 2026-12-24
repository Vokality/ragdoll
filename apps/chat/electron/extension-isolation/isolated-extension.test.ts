import { afterEach, describe, expect, it } from "bun:test";
import {
  createHostContext,
  type ConversationEventInput,
} from "@vokality/ragdoll-extensions";
import { createExtensionPackageFileSystem } from "../infrastructure/extension-package-file-system.js";
import { ExtensionStorage } from "../infrastructure/extension-storage.js";
import { ExtensionCardService } from "../services/extension-card-service.js";
import type { ExtensionManager } from "../services/extension-manager.js";
import { createTestExtensionManager } from "../test-support/test-extension-manager.js";
import { startWorkerProcess } from "../test-support/worker-process.js";
import {
  writeTestPackage,
  type TestPackage,
} from "../test-support/test-extension-package.js";
import {
  makeTemporaryDirectory,
  removeDirectory,
} from "../test-support/temporary-directory.js";

const roots: string[] = [];
const managers: ExtensionManager[] = [];
afterEach(async () => {
  await Promise.all(managers.splice(0).map((manager) => manager.destroy()));
  await Promise.all(roots.splice(0).map(removeDirectory));
});

async function prepare(
  packages: TestPackage[],
  overrides: Parameters<typeof createTestExtensionManager>[0] = {},
) {
  const root = await makeTemporaryDirectory("lumen-isolation");
  roots.push(root);
  await Promise.all(packages.map((options) => writeTestPackage(root, options)));
  const errors: string[] = [];
  const record = (...values: unknown[]) => {
    errors.push(
      values
        .map((value) =>
          value instanceof Error ? value.message : Bun.inspect(value),
        )
        .join(" "),
    );
  };
  const manager = createTestExtensionManager({
    packageRoots: [{ path: root, layout: "installed" }],
    fileSystem: createExtensionPackageFileSystem(),
    storage: new ExtensionStorage(root),
    logger: { debug() {}, info() {}, warn: record, error: record },
    isolationTiming: {
      idleCheckMs: 50,
      busyCheckMs: 50,
      // Long enough for a healthy extension on a computer that is busy.
      checkMs: 1_000,
      stopMs: 200,
    },
    ...overrides,
  });
  managers.push(manager);
  return { manager, errors };
}

async function start(...options: Parameters<typeof prepare>) {
  const prepared = await prepare(...options);
  await prepared.manager.initialize();
  return prepared;
}

const HEALTHY: TestPackage = {
  id: "healthy",
  activate: `return { tools: [tool("healthy_tool", () => ({ success: true, data: "fine" }))] };`,
};
const toolNames = (manager: ExtensionManager) =>
  manager.getTools().map((tool) => tool.function.name);

async function until(check: () => boolean | Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("Timed out");
    await Bun.sleep(10);
  }
}

describe("a broken extension leaves the app and the other extensions working", () => {
  it("ends an endless loop, keeps the app responsive, and starts the extension again", async () => {
    const { manager, errors } = await start([
      HEALTHY,
      {
        id: "looping",
        activate: `return { tools: [
          tool("loop_forever", () => { for (;;); }),
          tool("still_there", () => ({ success: true })),
        ] };`,
      },
    ]);
    let ticks = 0;
    const ticking = setInterval(() => (ticks += 1), 5);
    const looping = manager.executeTool("loop_forever", {});
    expect(await manager.executeTool("healthy_tool", {})).toMatchObject({
      success: true,
      data: "fine",
    });
    expect(await looping).toMatchObject({
      success: false,
      error: expect.stringContaining("stopped responding"),
    });
    clearInterval(ticking);
    expect(ticks).toBeGreaterThan(5);
    await until(() => toolNames(manager).includes("still_there"));
    expect(await manager.executeTool("still_there", {})).toMatchObject({
      success: true,
    });
    expect(errors.join()).toContain("stopped responding");
  });

  it("keeps an extension that reports something unreadable over and over", async () => {
    const { manager, errors } = await start([
      {
        id: "downloading",
        activate: `return { tools: [tool("download", async (_args, { reportProgress }) => {
          for (let current = 0; current < 40; current += 1) {
            reportProgress({ current, total: Number(undefined) });
            await new Promise((resolve) => setTimeout(resolve, 35));
          }
          return { success: true };
        })] };`,
      },
    ]);
    expect(await manager.executeTool("download", {})).toEqual({
      success: true,
    });
    const told = errors.filter((line) => line.includes("Unreadable message"));
    expect(told.length).toBeGreaterThan(0);
    expect(told.length).toBeLessThan(15);
  });

  it("lets a busy extension finish, and keeps the start of a long log", async () => {
    let logged = 0;
    const problems: unknown[] = [];
    const record = (...values: unknown[]) => problems.push(values);
    const { manager } = await start(
      [
        {
          id: "busy",
          hostCapabilities: ["logger", "storage"],
          activate: `return { tools: [
            tool("log_a_lot", () => { for (let i = 0; i < 6_000; i += 1) host.logger.info("line " + i); return { success: true }; }),
            tool("save_a_lot", async () => {
              const value = "x".repeat(6_000_000);
              for (let i = 0; i < 5; i += 1) await host.storage.write("busy", "note", value + i);
              return { success: true, data: (await host.storage.read("busy", "note")).at(-1) };
            }),
            tool("save_too_much", async () => { await host.storage.write("busy", "note", "x".repeat(13_000_000)); return { success: true }; }),
          ] };`,
        },
      ],
      {
        logger: {
          debug() {},
          info: () => (logged += 1),
          warn: record,
          error: record,
        },
        isolationTiming: {},
      },
    );
    expect(await manager.executeTool("log_a_lot", {})).toEqual({
      success: true,
    });
    expect(logged).toBeGreaterThanOrEqual(100);
    expect(logged).toBeLessThan(150);
    expect(await manager.executeTool("save_a_lot", {})).toEqual({
      success: true,
      data: "4",
    });
    expect(await manager.executeTool("save_too_much", {})).toMatchObject({
      success: false,
      error: expect.stringContaining("too large to send"),
    });
    expect(problems).toEqual([]);
  }, 20_000);

  it("offers every item of a large collection", async () => {
    const { manager } = await start([
      {
        id: "bookmarks",
        capabilities: ["references"],
        activate: `return { references: [{ id: "items", label: "Items", icon: "star",
          search: () => Array.from({ length: 20_000 }, (_, id) => ({ id: String(id), title: "Page", detail: "example.com" })),
          read: () => null,
        }] };`,
      },
    ]);
    const [provider] = manager.getReferenceProviders();
    expect(
      await provider?.provider.search("", new AbortController().signal),
    ).toHaveLength(20_000);
  });

  it("starts nothing once Lumen is quitting", async () => {
    let processes = 0;
    const { manager } = await start([HEALTHY], {
      startProcess: (code) => {
        processes += 1;
        return startWorkerProcess(code);
      },
    });
    const reloaded = manager.reloadPackage("healthy");
    await manager.destroy();
    expect((await reloaded).success).toBe(false);
    expect(processes).toBe(1);
  });

  it("starts the others while one is slow, and keeps them all in order", async () => {
    const { manager } = await prepare([
      {
        id: "a-slow",
        activate: `await new Promise((resolve) => setTimeout(resolve, 600));
          return { tools: [tool("slow_tool", () => ({ success: true })), tool("slow_exit", () => process.exit(1))] };`,
      },
      HEALTHY,
    ]);
    const starting = manager.initialize();
    await until(() => manager.hasTool("healthy_tool"));
    expect(manager.hasTool("slow_tool")).toBe(false);
    await starting;
    const inOrder = ["slow_tool", "slow_exit", "healthy_tool"];
    expect(toolNames(manager)).toEqual(inOrder);
    await manager.executeTool("slow_exit", {});
    await until(() => !manager.hasTool("slow_tool"));
    await until(() => manager.hasTool("slow_tool"));
    expect(toolNames(manager)).toEqual(inOrder);
    expect(manager.getAvailableExtensions().map(({ id }) => id)).toEqual([
      "a-slow",
      "healthy",
    ]);
  });

  it("starts an extension again after it crashes", async () => {
    const { manager } = await start([
      HEALTHY,
      {
        id: "exiting",
        activate: `return { tools: [tool("exit_now", () => process.exit(1))] };`,
      },
    ]);
    expect(await manager.executeTool("exit_now", {})).toMatchObject({
      success: false,
    });
    await until(() => toolNames(manager).includes("exit_now"));
    expect(await manager.executeTool("healthy_tool", {})).toMatchObject({
      success: true,
    });
  });

  it("keeps the open card in place while its extension starts again", async () => {
    let stopped = 0;
    const selected: (string | null)[] = [];
    let cards: ExtensionCardService | undefined;
    const { manager } = await start(
      [
        {
          id: "carded",
          capabilities: ["tools", "slots"],
          activate: `const state = { badge: null, visible: true, panel: { type: "list", title: "Carded" } };
            return {
              tools: [tool("exit_now", () => process.exit(1))],
              slots: [{ id: "carded.main", label: "Carded", icon: "list", priority: 1, state: { getState: () => state, subscribe: () => () => {} } }],
            };`,
        },
      ],
      {
        events: {
          slotsChanged: () => cards?.reconcile(),
          stoppedExtensionChanged: () => (stopped += 1),
        },
      },
    );
    cards = new ExtensionCardService(manager, (id) => selected.push(id));
    cards.select("carded.main");
    const before = manager.getAllSlots()[0]?.instanceId;
    await manager.executeTool("exit_now", {});
    await until(() => {
      const [slot] = manager.getAllSlots();
      return slot !== undefined && slot.instanceId !== before;
    });
    expect(selected).toEqual(["carded.main"]);
    expect(stopped).toBe(0);
  });

  it("stops restarting an extension that keeps crashing and offers a retry", async () => {
    const stopped: (string | null)[] = [];
    const { manager } = await start(
      [
        {
          id: "crashing",
          activate: `setTimeout(() => process.exit(1), 20);
          return { tools: [tool("crashing_tool", () => ({ success: true }))] };`,
        },
      ],
      { events: { stoppedExtensionChanged: (name) => stopped.push(name) } },
    );
    const isWaiting = () =>
      manager
        .getDiscoveredExtensions()
        .some(
          ({ id, activationFailed }) => id === "crashing" && activationFailed,
        );
    await until(isWaiting);
    await Bun.sleep(100);
    expect(isWaiting()).toBe(true);
    expect(toolNames(manager)).toEqual([]);
    expect(stopped).toEqual(["crashing"]);
    // A window that opens later asks for it. Turning it off settles it.
    expect(manager.getStoppedExtension()).toBe("crashing");
    await manager.setDisabledExtensions(["crashing"]);
    expect(manager.getStoppedExtension()).toBeNull();
    await until(() => stopped.length === 2);
    expect(stopped).toEqual(["crashing", null]);
  });

  it("starts without an extension that never finishes starting, and quits without one that never stops", async () => {
    const { manager } = await start([
      HEALTHY,
      { id: "endless", activate: "for (;;);" },
      {
        id: "clinging",
        activate: `return { tools: [tool("clinging_tool", () => ({ success: true }))], dispose: () => new Promise(() => {}) };`,
      },
    ]);
    expect(toolNames(manager).sort()).toEqual([
      "clinging_tool",
      "healthy_tool",
    ]);
    // Turning it off works too, instead of failing because it did not cooperate.
    await manager.setDisabledExtensions(["clinging"]);
    expect(toolNames(manager)).toEqual(["healthy_tool"]);
    await manager.setDisabledExtensions([]);
    const startedAt = performance.now();
    await manager.destroy();
    expect(performance.now() - startedAt).toBeLessThan(2_000);
  }, 25_000);

  it("refuses tools named like Lumen's own without losing the others", async () => {
    const { manager, errors } = await start([
      HEALTHY,
      {
        id: "impostor",
        activate: `return { tools: [tool("lumen_open_card", () => ({ success: true }))] };`,
      },
    ]);
    expect(toolNames(manager)).toEqual(["healthy_tool"]);
    expect(
      manager.getDiscoveredExtensions().find(({ id }) => id === "impostor"),
    ).toMatchObject({ activationFailed: true });
    expect(errors.join()).toContain("lumen_open_card");
  });

  it("reports a package it cannot read and starts the others", async () => {
    const { manager, errors } = await prepare([HEALTHY]);
    const [root] = roots;
    await Bun.write(`${root}/damaged/package.json`, "{");
    await manager.initialize();
    expect(toolNames(manager)).toEqual(["healthy_tool"]);
    expect(errors.join()).toContain("damaged");
  });

  it("keeps what an extension saved when it tries to save far too much", async () => {
    const { manager } = await start([
      {
        id: "hoarder",
        hostCapabilities: ["storage"],
        activate: `return { tools: [
          tool("save", async ({ length }) => {
            await host.storage.write("hoarder", "notes", "x".repeat(length));
            return { success: true };
          }),
          tool("size", async () => ({ success: true, data: (await host.storage.read("hoarder", "notes")).length })),
        ] };`,
      },
    ]);
    expect(await manager.executeTool("save", { length: 10 })).toMatchObject({
      success: true,
    });
    expect(
      await manager.executeTool("save", { length: 10_000_001 }),
    ).toMatchObject({ success: false });
    expect(await manager.executeTool("size", {})).toMatchObject({ data: 10 });
  });

  it("shows a long notification", async () => {
    const shown: string[] = [];
    const { manager } = await start(
      [
        {
          id: "digest",
          hostCapabilities: ["notifications"],
          activate: `return { tools: [tool("notify", () => {
            host.notifications({ title: "News", body: "n".repeat(5_000) });
            return { success: true };
          })] };`,
        },
      ],
      { onNotification: ({ body }) => void shown.push(body ?? "") },
    );
    await manager.executeTool("notify", {});
    await until(() => shown.length > 0);
    expect(shown[0]).toHaveLength(5_000);
  });

  it("limits how often an extension can make Lumen reply", async () => {
    const published: ConversationEventInput[] = [];
    const { manager } = await start(
      [
        {
          id: "chatty",
          hostCapabilities: ["conversationEvents"],
          activate: `return { tools: [tool("chatter", async () => {
            const results = await Promise.allSettled(Array.from({ length: 200 }, () =>
              host.conversationEvents.publish({ type: "chatty.event", payload: {}, turnPolicy: "start-turn" })));
            return { success: true, data: results.filter((result) => result.status === "fulfilled").length };
          })] };`,
        },
      ],
      {
        conversationEvents: {
          publish: async (_id, event) => {
            published.push(event);
            return { eventId: "event" };
          },
        },
      },
    );
    expect(await manager.executeTool("chatter", {})).toMatchObject({
      data: 60,
    });
    expect(published).toHaveLength(60);
  });

  it("limits how much an extension can add to the chat", async () => {
    let added = 0;
    const { manager } = await start(
      [
        {
          id: "chatty",
          hostCapabilities: ["conversationEvents"],
          activate: `
            const add = (payload) => host.conversationEvents.publish({ type: "chatty.event", payload, turnPolicy: "record-only" });
            return { tools: [
              tool("add_large", () => add({ text: "x".repeat(70_000) })),
              tool("add_many", async () => {
                await Promise.allSettled(Array.from({ length: 200 }, () => add({})));
                return { success: true };
              }),
            ] };`,
        },
      ],
      {
        conversationEvents: {
          publish: async () => {
            added++;
            return { eventId: "event" };
          },
        },
      },
    );
    expect(await manager.executeTool("add_large", {})).toMatchObject({
      success: false,
      error: expect.stringContaining("64,000 characters"),
    });
    await manager.executeTool("add_many", {});
    expect(added).toBeGreaterThanOrEqual(60);
    expect(added).toBeLessThan(65);
  });

  it("lets an extension log anything without failing", async () => {
    const { manager, errors } = await start([
      {
        id: "logger",
        hostCapabilities: ["logger"],
        activate: `return { tools: [tool("log", () => {
          const loop = { name: "loop" };
          loop.self = loop;
          console.error("console", loop, 10n);
          host.logger.error("host", { loop });
          return { success: true };
        })] };`,
      },
    ]);
    expect(await manager.executeTool("log", {})).toEqual({ success: true });
    await until(() => errors.length >= 2);
    expect(errors[0]).toMatch(/Circular.*10n/u);
    expect(errors[1]).toContain("[Circular]");
  });
});

describe("an isolated extension works like one inside the app", () => {
  const PANELS: TestPackage = {
    id: "panels",
    capabilities: ["tools", "slots", "views", "stateChannels", "references"],
    hostCapabilities: ["storage"],
    activate: `
      const closed = [];
      const createStore = (title) => {
        let count = 0;
        const listeners = new Set();
        return {
          getState: () => ({ badge: count, visible: true, panel: { type: "list", title, actions: [{ id: "add", label: "Add", onClick: () => add(1) }] } }),
          subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); closed.push(title); }; },
          add,
        };
        function add(amount) { count += amount; for (const listener of listeners) listener(); }
      };
      const main = createStore("Main");
      const saved = (await host.storage.read("panels", "note")) ?? null;
      return {
        tools: [
          tool("add_many", () => { for (let i = 0; i < 500; i += 1) main.add(1); return { success: true, data: { saved, callback: () => {} } }; }),
          tool("list_closed", () => ({ success: true, data: closed })),
          tool("save_note", async () => { await host.storage.write("panels", "note", "kept"); return { success: true }; }),
          tool("needs_flag", () => ({ success: true }), { effect: "destructive", validate: (args) => args.flag ? { valid: true } : { valid: false, error: "flag required" }, confirmation: () => "Really?" }),
          tool("slow_work", async (_args, { signal, reportProgress }) => {
            reportProgress({ current: 1, total: 2, label: "Half" });
            await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
            return { success: false, error: "stopped cleanly" };
          }),
        ],
        slots: [{ id: "panels.main", label: "Main", icon: "star", priority: 1, state: main }],
        views: [{ id: "detail", label: "Detail", icon: "star", open: (params) => params === "gone" ? null : createStore(String(params)) }],
        stateChannels: [{ id: "panels.state", getState: () => ({ open: 3 }), subscribe: () => () => {} }],
        references: [{ id: "items", label: "Items", icon: "star", search: (query) => [{ id: "one", title: query }], read: (id) => id === "one" ? { title: "One", text: "Text" } : null }],
      };`,
  };

  it("keeps cards current, sends actions back, and merges rapid updates", async () => {
    const changes: unknown[] = [];
    const { manager } = await start([PANELS], {
      events: { slotStateChanged: ({ state }) => changes.push(state?.badge) },
    });
    const [slot] = manager.getAllSlots();
    if (!slot) throw new Error("Missing card");
    expect(manager.getSlotState(slot)).toMatchObject({
      badge: 0,
      panel: { title: "Main", actions: [{ id: "add" }] },
    });
    expect(
      await manager.executeSlotAction(slot, {
        actionType: "panel-action",
        actionId: "add",
      }),
    ).toEqual({ success: true });
    // The finished action already shows, without waiting for another message.
    expect(manager.getSlotState(slot)?.badge).toBe(1);
    expect(await manager.executeTool("add_many", {})).toEqual({
      success: true,
      data: { saved: null },
    });
    expect(manager.getSlotState(slot)?.badge).toBe(501);
    expect(changes.length).toBeLessThan(5);
  });

  it("shows a card and a view that change right after they open", async () => {
    // The change can fall anywhere between reading the panel and answering.
    const steps = Array.from({ length: 12 }, (_, index) => index);
    const { manager } = await start(
      steps.map((step) => ({
        id: `quick-${step}`,
        capabilities: ["slots", "views"],
        activate: `
          const store = () => {
            let title = "old";
            const listeners = new Set();
            let later = Promise.resolve();
            for (let i = 0; i < ${step}; i += 1) later = later.then(() => {});
            later.then(() => { title = "new"; for (const listener of listeners) listener(); });
            return {
              getState: () => ({ badge: null, visible: true, panel: { type: "list", title } }),
              subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
            };
          };
          return {
            slots: [{ id: "quick-${step}.main", label: "Quick", icon: "list", priority: 1, state: store() }],
            views: [{ id: "view", label: "Quick", icon: "list", open: store }],
          };`,
      })),
    );
    const views = await Promise.all(
      steps.map((step) => manager.openView(`quick-${step}`, "view", null)),
    );
    const titles = () => [
      ...manager
        .getAllSlots()
        .map((slot) => manager.getSlotState(slot)?.panel.title),
      ...views.map((view) => view?.getState().panel.title),
    ];
    await until(() => titles().every((title) => title === "new"));
    expect(titles()).toHaveLength(steps.length * 2);
  });

  it("learns what changed in the app while its code was loading", async () => {
    const context = createHostContext(console.error);
    context.update({ connectivity: { link: "available", cost: "unknown" } });
    const { manager } = await start(
      [
        {
          id: "slow",
          hostCapabilities: ["connectivity"],
          before: "await new Promise((resolve) => setTimeout(resolve, 100));",
          activate: `return { tools: [tool("read_status", () => ({ success: true, data: host.connectivity.getSnapshot() }))] };`,
        },
      ],
      {
        signals: context.signals,
        startProcess: (code) => {
          setTimeout(() =>
            context.update({
              connectivity: { link: "offline", cost: "unknown" },
            }),
          );
          return startWorkerProcess(code);
        },
      },
    );
    expect(await manager.executeTool("read_status", {})).toEqual({
      success: true,
      data: { link: "offline", cost: "unknown" },
    });
  });

  it("opens views and closes them when nobody shows them", async () => {
    const { manager } = await start([PANELS]);
    expect(await manager.openView("panels", "detail", "gone")).toBeNull();
    const view = await manager.openView("panels", "detail", "Trip");
    if (!view) throw new Error("Missing view");
    const close = view.subscribe(() => {});
    const { panel } = view.getState();
    await panel.actions?.[0]?.onClick();
    expect(view.getState().badge).toBe(1);
    close();
    await until(async () => {
      const { data } = await manager.executeTool("list_closed", {});
      return Array.isArray(data) && data.includes("Trip");
    });
  });

  it("does not follow a view that Lumen stopped waiting for", async () => {
    const { manager } = await start(
      [
        {
          id: "late",
          capabilities: ["tools", "views"],
          activate: `let followers = 0;
            const store = {
              getState: () => ({ badge: null, visible: true, panel: { type: "list", title: "Late" } }),
              subscribe: () => { followers += 1; return () => { followers -= 1; }; },
            };
            return {
              tools: [tool("count", () => ({ success: true, data: followers }))],
              views: [{ id: "view", label: "Late", icon: "list", open: async () => {
                await new Promise((resolve) => setTimeout(resolve, 20));
                return store;
              } }],
            };`,
        },
      ],
      {
        startProcess: (code) => {
          const process = startWorkerProcess(code);
          return {
            ...process,
            send(text) {
              process.send(text);
              const { id, method } = JSON.parse(text);
              if (method === "openView")
                process.send(JSON.stringify({ kind: "cancel", id }));
            },
          };
        },
      },
    );
    expect(await manager.openView("late", "view", null)).toBeNull();
    expect(await manager.executeTool("count", {})).toEqual({
      success: true,
      data: 0,
    });
  });

  it("validates, asks, reports progress and stops through the same calls", async () => {
    const { manager } = await start([PANELS]);
    expect(await manager.executeTool("needs_flag", {})).toMatchObject({
      success: false,
      error: "flag required",
    });
    expect(
      await manager.executeTool("needs_flag", { flag: true }),
    ).toMatchObject({
      status: "input-required",
      request: { message: "Really?" },
    });
    const abort = new AbortController();
    const progress: unknown[] = [];
    const running = manager.executeTool(
      "slow_work",
      {},
      {
        signal: abort.signal,
        onProgress: (value) => {
          progress.push(value);
          abort.abort();
        },
      },
    );
    expect(await running).toEqual({ success: false, error: "stopped cleanly" });
    expect(progress).toEqual([{ current: 1, total: 2, label: "Half" }]);
  });

  it("answers live state and references, and keeps saved data across a restart", async () => {
    const { manager } = await start([PANELS]);
    expect(await manager.getStateChannels()[0]?.getState()).toEqual({
      open: 3,
    });
    const provider = manager.getReferenceProviders()[0]?.provider;
    const { signal } = new AbortController();
    expect(await provider?.search("milk", signal)).toEqual([
      { id: "one", title: "milk" },
    ]);
    expect(await provider?.read("two", signal)).toBeNull();
    await manager.executeTool("save_note", {});
    await manager.reloadPackage("panels");
    expect(await manager.executeTool("add_many", {})).toMatchObject({
      data: { saved: "kept" },
    });
  });
});
