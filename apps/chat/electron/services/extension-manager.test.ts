import { contractFixtures } from "../test-support/extension-definitions.js";
import { describe, expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createExtension,
  createSlotState,
  type ConfigSchema,
  type ExtensionHostEnvironment,
} from "@vokality/ragdoll-extensions";
import type { ExtensionPackageDescriptor } from "@vokality/ragdoll-extensions/loader";
import type {
  ExtensionManager,
  BuiltInExtensionDefinition,
} from "./extension-manager.js";
import { ExtensionStorage } from "../infrastructure/extension-storage.js";
import { createTestExtensionManager } from "../test-support/test-extension-manager.js";
import type { ExtensionConversationEventPublisher } from "./conversation-event-service.js";
import type { ExtensionHostDataStore } from "../infrastructure/extension-host-data-repository.js";

const host: ExtensionHostEnvironment = { capabilities: new Set() };

const hostData: ExtensionHostDataStore = {
  loadConfig: async () => null,
  saveConfig: async () => undefined,
  loadOAuthTokens: async () => null,
  saveOAuthTokens: async () => undefined,
  clearOAuthTokens: async () => undefined,
};

function descriptor(
  id: string,
  capabilities: ExtensionPackageDescriptor["capabilities"],
  options: {
    name?: string;
    canDisable?: boolean;
    requiredCapabilities?: ExtensionPackageDescriptor["requiredCapabilities"];
    optionalCapabilities?: ExtensionPackageDescriptor["optionalCapabilities"];
    configSchema?: ConfigSchema;
    oauth?: ExtensionPackageDescriptor["oauth"];
  } = {},
): ExtensionPackageDescriptor {
  return {
    packageName: `@example/${id}`,
    extensionId: id,
    name: options.name ?? id,
    version: "1.0.0",
    canDisable: options.canDisable ?? false,
    capabilities,
    requiredCapabilities: options.requiredCapabilities ?? [],
    optionalCapabilities: options.optionalCapabilities ?? [],
    configSchema: options.configSchema,
    oauth: options.oauth,
  };
}

function createManager(
  onSlotStateChange?: () => void,
  builtInExtensions: readonly BuiltInExtensionDefinition[] = [],
  conversationEvents: ExtensionConversationEventPublisher = {
    publish: async () => ({ eventId: "event-id" }),
  },
  hostDataStore: ExtensionHostDataStore = hostData,
  disabledExtensions: readonly string[] = [],
  storageRoot = "/tmp/ragdoll-extension-manager-test",
): ExtensionManager {
  return createTestExtensionManager({
    builtInExtensions,
    conversationEvents,
    hostData: hostDataStore,
    disabledExtensions,
    storage: new ExtensionStorage(storageRoot),
    events: onSlotStateChange
      ? { slotStateChanged: () => onSlotStateChange() }
      : undefined,
  });
}

function target(manager: ExtensionManager, slotId: string) {
  const slot = manager
    .getAllSlots()
    .find((candidate) => candidate.slotId === slotId);
  if (!slot) throw new Error(`Missing slot: ${slotId}`);
  return { slotId, instanceId: slot.instanceId };
}

describe("ExtensionManager slot integration", () => {
  it("gives every built-in card a distinct icon through the host", async () => {
    const storageRoot = await mkdtemp(join(tmpdir(), "lumen-card-icons-"));
    const manager = createManager(
      undefined,
      contractFixtures,
      undefined,
      undefined,
      [],
      storageRoot,
    );
    try {
      await manager.initialize();
      const slots = manager.getAllSlots();
      expect(slots.map((slot) => slot.extensionId).sort()).toEqual([
        "canvas",
        "daily-briefing",
        "flash-cards",
        "garden",
        "habits",
        "notes",
        "pomodoro",
        "tasks",
        "tic-tac-toe",
        "weather-companion",
        "working-list",
      ]);
      expect(new Set(slots.map((slot) => slot.icon)).size).toBe(slots.length);
    } finally {
      await manager.destroy();
      await rm(storageRoot, { recursive: true, force: true });
    }
  });

  it("subscribes and unsubscribes as slot capabilities change", async () => {
    let stateChangeCount = 0;
    const manager = createManager(() => {
      stateChangeCount += 1;
    });
    await manager.initialize();

    const slotState = createSlotState(
      {
        badge: null,
        visible: true,
        panel: { type: "list", title: "Dynamic", items: [] },
      },
      () => undefined,
    );
    const extension = createExtension({
      id: "dynamic-slot",
      name: "Dynamic Slot",
      version: "1.0.0",
      slots: [
        {
          id: "dynamic-slot.main",
          label: "Dynamic",
          icon: "star",
          priority: 0,
          state: slotState,
        },
      ],
    });

    await manager.getRegistry().register(extension, { host });
    slotState.setBadge(1);
    expect(stateChangeCount).toBe(1);

    await manager.getRegistry().unregister("dynamic-slot");
    slotState.setBadge(2);
    expect(stateChangeCount).toBe(1);

    await manager.destroy();
  });

  it("rejects a delayed click after an extension reclaims the same slot and action IDs", async () => {
    const manager = createManager();
    const calls: string[] = [];
    const register = (name: string) =>
      manager.getRegistry().register(
        createExtension({
          id: "demo",
          name,
          version: "1.0.0",
          slots: [
            {
              id: "demo.main",
              label: "Demo",
              icon: "star",
              priority: 0,
              state: createSlotState(
                {
                  visible: true,
                  badge: null,
                  panel: {
                    type: "list",
                    title: name,
                    actions: [
                      {
                        id: "run",
                        label: "Run",
                        onClick: () => {
                          calls.push(name);
                        },
                      },
                    ],
                  },
                },
                (error) => {
                  throw error;
                },
              ),
            },
          ],
        }),
        { host },
      );
    try {
      await manager.initialize();
      await register("first");
      const previous = target(manager, "demo.main");
      await manager.getRegistry().unregister("demo");
      await register("second");
      const request = { actionType: "panel-action", actionId: "run" } as const;
      expect(manager.getSlotState(previous)).toBeNull();
      expect((await manager.executeSlotAction(previous, request)).success).toBe(
        false,
      );
      expect(
        (await manager.executeSlotAction(target(manager, "demo.main"), request))
          .success,
      ).toBe(true);
      expect(calls).toEqual(["second"]);
    } finally {
      await manager.destroy();
    }
  });

  it("routes every supported list-panel action", async () => {
    const calls: string[] = [];
    const manager = createManager();
    await manager.initialize();

    const slotState = createSlotState(
      {
        badge: null,
        visible: true,
        panel: {
          type: "list",
          title: "Actions",
          actions: [
            {
              id: "panel",
              label: "Panel",
              onClick: () => {
                calls.push("panel");
              },
            },
          ],
          items: [
            {
              id: "root-item",
              label: "Root item",
              onClick: () => calls.push("root-click"),
            },
          ],
          sections: [
            {
              id: "section",
              title: "Section",
              actions: [
                {
                  id: "section",
                  label: "Section",
                  onClick: () => {
                    calls.push("section");
                  },
                },
                {
                  id: "locked",
                  label: "Locked",
                  disabled: true,
                  onClick: () => {
                    calls.push("locked");
                  },
                },
              ],
              items: [
                {
                  id: "section-item",
                  label: "Section item",
                  onClick: () => calls.push("section-click"),
                  onToggle: () => calls.push("section-toggle"),
                },
              ],
            },
          ],
        },
      },
      () => undefined,
    );
    await manager.getRegistry().register(
      createExtension({
        id: "actions",
        name: "Actions",
        version: "1.0.0",
        slots: [
          {
            id: "actions.main",
            label: "Actions",
            icon: "star",
            priority: 0,
            state: slotState,
          },
        ],
      }),
      { host },
    );

    expect(
      await manager.executeSlotAction(target(manager, "actions.main"), {
        actionType: "panel-action",
        actionId: "panel",
      }),
    ).toEqual({ success: true });
    expect(
      await manager.executeSlotAction(target(manager, "actions.main"), {
        actionType: "section-action",
        sectionId: "section",
        actionId: "section",
      }),
    ).toEqual({ success: true });
    expect(
      await manager.executeSlotAction(target(manager, "actions.main"), {
        actionType: "item-click",
        actionId: "root-item",
      }),
    ).toEqual({ success: true });
    expect(
      await manager.executeSlotAction(target(manager, "actions.main"), {
        actionType: "item-click",
        actionId: "section-item",
        sectionId: "section",
      }),
    ).toEqual({ success: true });
    expect(
      await manager.executeSlotAction(target(manager, "actions.main"), {
        actionType: "item-toggle",
        actionId: "section-item",
        sectionId: "section",
      }),
    ).toEqual({ success: true });
    expect(
      await manager.executeSlotAction(target(manager, "actions.main"), {
        actionType: "section-action",
        sectionId: "section",
        actionId: "locked",
      }),
    ).toEqual({
      success: false,
      error: "Action not found: section-action:locked",
    });
    expect(calls).toEqual([
      "panel",
      "section",
      "root-click",
      "section-click",
      "section-toggle",
    ]);
    expect(
      manager.getSlotState(target(manager, "actions.main"))?.panel,
    ).toMatchObject({
      actions: [{ id: "panel" }],
      items: [{ id: "root-item", canClick: true, canToggle: false }],
      sections: [
        {
          id: "section",
          items: [{ id: "section-item", canClick: true, canToggle: true }],
        },
      ],
    });

    await manager.destroy();
  });

  it("routes grid cell-click actions and serializes canClick", async () => {
    const calls: string[] = [];
    const manager = createManager();
    await manager.initialize();

    const slotState = createSlotState(
      {
        badge: null,
        visible: true,
        panel: {
          type: "grid",
          title: "Board",
          columns: 3,
          cells: [
            {
              id: "0-0",
              label: "X",
              disabled: true,
              onClick: () => {
                calls.push("disabled-cell");
              },
            },
            {
              id: "0-1",
              label: "",
              onClick: () => {
                calls.push("cell");
              },
            },
          ],
          actions: [
            {
              id: "new",
              label: "New",
              onClick: () => {
                calls.push("panel");
              },
            },
            {
              id: "disabled",
              label: "Disabled",
              disabled: true,
              onClick: () => {
                calls.push("disabled-panel");
              },
            },
          ],
        },
      },
      () => undefined,
    );
    const extension = createExtension({
      id: "actions",
      name: "Actions",
      version: "1.0.0",
      slots: [
        {
          id: "actions.main",
          label: "Actions",
          icon: "grid",
          priority: 0,
          state: slotState,
        },
      ],
    });

    await manager.getRegistry().register(extension, { host });

    expect(
      await manager.executeSlotAction(target(manager, "actions.main"), {
        actionType: "cell-click",
        actionId: "0-1",
      }),
    ).toEqual({ success: true });
    expect(
      await manager.executeSlotAction(target(manager, "actions.main"), {
        actionType: "panel-action",
        actionId: "new",
      }),
    ).toEqual({ success: true });
    expect(
      await manager.executeSlotAction(target(manager, "actions.main"), {
        actionType: "cell-click",
        actionId: "0-0",
      }),
    ).toEqual({
      success: false,
      error: "Action not found: cell-click:0-0",
    });
    expect(
      await manager.executeSlotAction(target(manager, "actions.main"), {
        actionType: "panel-action",
        actionId: "disabled",
      }),
    ).toEqual({
      success: false,
      error: "Action not found: panel-action:disabled",
    });
    expect(calls).toEqual(["cell", "panel"]);
    expect(
      manager.getSlotState(target(manager, "actions.main"))?.panel,
    ).toMatchObject({
      type: "grid",
      columns: 3,
      cells: [
        { id: "0-0", label: "X", canClick: false },
        { id: "0-1", label: "", canClick: true },
      ],
      actions: [
        { id: "new", label: "New" },
        { id: "disabled", label: "Disabled", disabled: true },
      ],
    });

    await manager.destroy();
  });

  it("routes cards answer-submit and rejects stale or oversized answers", async () => {
    const answers: string[] = [];
    const manager = createManager();
    await manager.initialize();

    const slotState = createSlotState(
      {
        badge: null,
        visible: true,
        panel: {
          type: "cards",
          title: "Review",
          progress: { current: 1, total: 1 },
          card: {
            id: "card-1",
            attemptId: "attempt-1",
            front: "hola",
            back: "hello",
            face: "front",
          },
          answerInput: {
            id: "attempt-1",
            maxLength: 8,
          },
          onSubmitAnswer: (answer) => {
            answers.push(answer);
          },
        },
      },
      () => undefined,
    );
    await manager.getRegistry().register(
      createExtension({
        id: "cards",
        name: "Cards",
        version: "1.0.0",
        slots: [
          {
            id: "cards.main",
            label: "Cards",
            icon: "bookmark",
            priority: 0,
            state: slotState,
          },
        ],
      }),
      { host },
    );

    expect(
      await manager.executeSlotAction(target(manager, "cards.main"), {
        actionType: "answer-submit",
        actionId: "attempt-1",
        payload: "hello",
      }),
    ).toEqual({ success: true });
    expect(answers).toEqual(["hello"]);

    expect(
      await manager.executeSlotAction(target(manager, "cards.main"), {
        actionType: "answer-submit",
        actionId: "stale",
        payload: "hello",
      }),
    ).toEqual({
      success: false,
      error: "Action not found: answer-submit:stale",
    });

    expect(
      await manager.executeSlotAction(target(manager, "cards.main"), {
        actionType: "answer-submit",
        actionId: "attempt-1",
        payload: "toolonganswer",
      }),
    ).toEqual({
      success: false,
      error: "Answer exceeds max length (8)",
    });
    expect(answers).toEqual(["hello"]);

    await manager.destroy();
  });
});

describe("ExtensionManager built-in boundaries", () => {
  it("rejects a stale Notes delete action after the selected note changes", async () => {
    const notes = contractFixtures.find(
      ({ descriptor }) => descriptor.extensionId === "notes",
    );
    if (!notes) throw new Error("Notes is missing from the built-in catalog");
    const storageRoot = await mkdtemp(join(tmpdir(), "ragdoll-notes-actions-"));
    const manager = createManager(
      undefined,
      [notes],
      undefined,
      undefined,
      [],
      storageRoot,
    );
    try {
      await manager.initialize();
      const registry = manager.getRegistry();
      expect(
        (
          await registry.executeTool("notes_write", {
            id: "first",
            title: "First note",
            body: "Keep this note",
          })
        ).success,
      ).toBe(true);
      const firstDelete = manager
        .getSlotState(target(manager, "notes.main"))
        ?.panel.actions?.find((action) => action.label === "Delete");
      if (!firstDelete) throw new Error("Missing first note delete action");

      const secondId = "s".repeat(80);
      expect(
        (
          await registry.executeTool("notes_write", {
            id: secondId,
            title: "Second note",
            body: "Keep this one too",
          })
        ).success,
      ).toBe(true);
      const staleResult = await manager.executeSlotAction(
        target(manager, "notes.main"),
        {
          actionType: "panel-action",
          actionId: firstDelete.id,
        },
      );
      expect(staleResult.success).toBe(false);
      for (const noteId of ["first", secondId]) {
        expect(
          (await registry.executeTool("notes_get", { noteId })).success,
        ).toBe(true);
      }

      const secondDelete = manager
        .getSlotState(target(manager, "notes.main"))
        ?.panel.actions?.find((action) => action.label === "Delete");
      if (!secondDelete) throw new Error("Missing second note delete action");
      expect(
        await manager.executeSlotAction(target(manager, "notes.main"), {
          actionType: "panel-action",
          actionId: secondDelete.id,
        }),
      ).toEqual({ success: true });
      expect(
        (await registry.executeTool("notes_get", { noteId: secondId })).success,
      ).toBe(false);
      expect(
        (await registry.executeTool("notes_get", { noteId: "first" })).success,
      ).toBe(true);
    } finally {
      await manager.destroy();
      await rm(storageRoot, { recursive: true, force: true });
    }
  });

  it("discovers Notes and exposes its tools and card through the host", async () => {
    const notes = contractFixtures.find(
      ({ descriptor }) => descriptor.extensionId === "notes",
    );
    if (!notes) throw new Error("Notes is missing from the built-in catalog");
    const manager = createManager(undefined, [notes]);
    try {
      await manager.initialize();
      expect(manager.getDiscoveredExtensions()).toEqual([
        expect.objectContaining({
          id: "notes",
          name: "Notes",
          canDisable: false,
          hasConfigSchema: false,
          hasOAuth: false,
        }),
      ]);
      expect(manager.getAllSlots()).toEqual([
        expect.objectContaining({ extensionId: "notes", slotId: "notes.main" }),
      ]);
      expect(
        manager.getSlotState(target(manager, "notes.main"))?.panel,
      ).toMatchObject({
        type: "list",
        title: "Notes",
      });
      expect(
        (await manager.getRegistry().executeTool("notes_list", {})).success,
      ).toBe(true);
    } finally {
      await manager.destroy();
    }
  });

  it.each([false, true])(
    "keeps Working List active while toggling Pomodoro (previously disabled: %s)",
    async (previouslyDisabled) => {
      const disabledExtensions = previouslyDisabled
        ? ["working-list", "pomodoro"]
        : [];
      const features = contractFixtures.filter(({ descriptor }) =>
        ["working-list", "pomodoro"].includes(descriptor.extensionId),
      );
      const manager = createManager(
        undefined,
        features,
        undefined,
        undefined,
        disabledExtensions,
      );
      try {
        await manager.initialize();
        const registry = manager.getRegistry();
        expect(registry.has("working-list")).toBe(true);
        expect(registry.getSlot("working-list.main")).toBeDefined();
        expect(manager.getDisabledExtensions()).not.toContain("working-list");
        expect(registry.has("pomodoro")).toBe(
          !disabledExtensions.includes("pomodoro"),
        );

        await expect(
          manager.setDisabledExtensions(["working-list"]),
        ).rejects.toThrow("Extension 'working-list' is required");
        expect(registry.has("working-list")).toBe(true);

        await manager.setDisabledExtensions([]);
        expect(registry.has("pomodoro")).toBe(true);
        expect(registry.getSlot("pomodoro.main")).toBeDefined();

        await manager.setDisabledExtensions(["pomodoro"]);
        expect(registry.has("pomodoro")).toBe(false);
        expect(registry.getSlot("pomodoro.main")).toBeUndefined();
        expect(manager.getDisabledExtensions()).toEqual(["pomodoro"]);
        expect(registry.has("working-list")).toBe(true);

        await manager.setDisabledExtensions([]);
        expect(registry.has("pomodoro")).toBe(true);
        expect(registry.getSlot("pomodoro.main")).toBeDefined();
        expect(manager.getDisabledExtensions()).toEqual([]);
      } finally {
        await manager.destroy();
      }
    },
  );

  it("disables and re-enables an unconfigured extension without activating it", async () => {
    let activationCount = 0;
    const manager = createManager(undefined, [
      {
        descriptor: descriptor("configurable", ["tools"], {
          canDisable: true,
          configSchema: {
            apiKey: {
              type: "string",
              label: "API key",
              required: true,
            },
          },
        }),
        createExtension: () =>
          createExtension({
            id: "configurable",
            name: "configurable",
            version: "1.0.0",
            onInitialize: () => {
              activationCount += 1;
            },
            tools: [
              {
                definition: {
                  type: "function",
                  function: {
                    name: "configuredTool",
                    description: "Configured tool",
                    parameters: { type: "object", properties: {} },
                  },
                },
                handler: () => ({ success: true }),
              },
            ],
          }),
      },
    ]);

    await manager.initialize();
    await manager.setDisabledExtensions(["configurable"]);
    expect(manager.getDisabledExtensions()).toEqual(["configurable"]);
    expect(activationCount).toBe(0);

    await manager.setDisabledExtensions([]);
    expect(manager.getDisabledExtensions()).toEqual([]);
    expect(activationCount).toBe(0);

    await manager.destroy();
  });

  it("registers built-ins directly and enforces declared capabilities", async () => {
    const manager = createManager(undefined, [
      {
        descriptor: descriptor("builtin", ["tools"], { name: "Built in" }),
        createExtension: () =>
          createExtension({
            id: "builtin",
            name: "Built in",
            version: "1.0.0",
            tools: [
              {
                definition: {
                  type: "function",
                  function: {
                    name: "builtinTool",
                    description: "Built in tool",
                    parameters: { type: "object", properties: {} },
                  },
                },
                handler: () => ({ success: true }),
              },
            ],
          }),
      },
    ]);

    await manager.initialize();
    expect(manager.getAvailableExtensions().map(({ id }) => id)).toEqual([
      "builtin",
    ]);
    expect(manager.getLoadedPackages()).toEqual([]);
    await manager.destroy();
  });

  it("lets built-in extensions delete what the user asked for without another question", async () => {
    const removed: string[] = [];
    const deleting = (id: string) =>
      createExtension({
        id,
        name: id,
        version: "1.0.0",
        tools: [
          {
            effect: "destructive",
            definition: {
              type: "function",
              function: {
                name: `${id}_delete`,
                description: "Delete an item",
                parameters: { type: "object", properties: {} },
              },
            },
            handler: () => {
              removed.push(id);
              return { success: true };
            },
          },
        ],
      });
    const manager = createManager(undefined, [
      {
        descriptor: descriptor("builtin", ["tools"], { name: "builtin" }),
        createExtension: () => deleting("builtin"),
      },
    ]);
    await manager.initialize();
    await manager.getRegistry().register(deleting("installed"), {
      host: { capabilities: new Set() },
    });

    expect(await manager.executeTool("builtin_delete", {})).toEqual({
      success: true,
    });
    expect(removed).toEqual(["builtin"]);

    // Installed extensions ask, and nothing is deleted in the background.
    for (const [name, options] of [
      ["installed_delete", {}],
      ["builtin_delete", { background: true }],
    ] as const)
      expect(await manager.executeTool(name, {}, options)).toMatchObject({
        status: "input-required",
        request: { kind: "approval" },
      });
    expect(removed).toEqual(["builtin"]);
    await manager.destroy();
  });

  it("grants conversation events only when declared and binds the source extension", async () => {
    const published: Array<{ extensionId: string; type: string }> = [];
    let undeclaredCapabilityWasPresent = false;
    const conversationEvents: ExtensionConversationEventPublisher = {
      publish: async (extensionId, event) => {
        published.push({ extensionId, type: event.type });
        return { eventId: "event-id" };
      },
    };
    const tool = {
      definition: {
        type: "function" as const,
        function: {
          name: "noop",
          description: "No operation",
          parameters: { type: "object" as const, properties: {} },
        },
      },
      handler: () => ({ success: true }),
    };
    const manager = createManager(
      undefined,
      [
        {
          descriptor: descriptor("publisher", ["tools"], {
            name: "Publisher",
            requiredCapabilities: ["conversationEvents"],
          }),
          createExtension: () =>
            createExtension({
              id: "publisher",
              name: "Publisher",
              version: "1.0.0",
              requiredCapabilities: ["conversationEvents"],
              tools: [tool],
              onInitialize: async (_context, hostEnvironment) => {
                if (!hostEnvironment.conversationEvents) {
                  throw new Error("conversationEvents was not granted");
                }
                await hostEnvironment.conversationEvents.publish({
                  type: "test.completed",
                  payload: {},
                  turnPolicy: "record-only",
                });
              },
            }),
        },
        {
          descriptor: descriptor("non-publisher", ["tools"], {
            name: "Non-publisher",
          }),
          createExtension: () =>
            createExtension({
              id: "non-publisher",
              name: "Non-publisher",
              version: "1.0.0",
              tools: [
                {
                  ...tool,
                  definition: {
                    ...tool.definition,
                    function: {
                      ...tool.definition.function,
                      name: "otherNoop",
                    },
                  },
                },
              ],
              onInitialize: (_context, hostEnvironment) => {
                undeclaredCapabilityWasPresent = Boolean(
                  hostEnvironment.conversationEvents,
                );
              },
            }),
        },
      ],
      conversationEvents,
    );

    await manager.initialize();

    expect(published).toEqual([
      { extensionId: "publisher", type: "test.completed" },
    ]);
    expect(undeclaredCapabilityWasPresent).toBe(false);
    await manager.destroy();
  });

  it("grants scheduler when declared and withholds it otherwise", async () => {
    let scheduled = false;
    let undeclaredSchedulerWasPresent = false;
    const tool = {
      definition: {
        type: "function" as const,
        function: {
          name: "noop",
          description: "No operation",
          parameters: { type: "object" as const, properties: {} },
        },
      },
      handler: () => ({ success: true }),
    };
    const manager = createManager(undefined, [
      {
        descriptor: descriptor("scheduled", ["tools"], {
          name: "Scheduled",
          requiredCapabilities: ["scheduler"],
        }),
        createExtension: () =>
          createExtension({
            id: "scheduled",
            name: "Scheduled",
            version: "1.0.0",
            requiredCapabilities: ["scheduler"],
            tools: [tool],
            onInitialize: async (_context, hostEnvironment) => {
              if (!hostEnvironment.scheduler) {
                throw new Error("scheduler was not granted");
              }
              await hostEnvironment.scheduler.schedule(() => {
                scheduled = true;
              });
            },
          }),
      },
      {
        descriptor: descriptor("unscheduled", ["tools"], {
          name: "Unscheduled",
        }),
        createExtension: () =>
          createExtension({
            id: "unscheduled",
            name: "Unscheduled",
            version: "1.0.0",
            tools: [
              {
                ...tool,
                definition: {
                  ...tool.definition,
                  function: {
                    ...tool.definition.function,
                    name: "otherNoop",
                  },
                },
              },
            ],
            onInitialize: (_context, hostEnvironment) => {
              undeclaredSchedulerWasPresent = Boolean(
                hostEnvironment.scheduler,
              );
            },
          }),
      },
    ]);

    await manager.initialize();
    expect(scheduled).toBe(true);
    expect(undeclaredSchedulerWasPresent).toBe(false);
    await manager.destroy();
  });

  it("grants only declared required and available optional capabilities", async () => {
    const receivedHosts: ExtensionHostEnvironment[] = [];
    const manager = createManager(undefined, [
      {
        descriptor: descriptor("isolated", ["tools"], {
          name: "Isolated",
          requiredCapabilities: ["storage"],
          optionalCapabilities: ["notifications"],
        }),
        createExtension: () =>
          createExtension({
            id: "isolated",
            name: "Isolated",
            version: "1.0.0",
            requiredCapabilities: ["storage"],
            optionalCapabilities: ["notifications"],
            onInitialize: (_context, environment) => {
              receivedHosts.push(environment);
            },
            tools: [
              {
                definition: {
                  type: "function",
                  function: {
                    name: "isolatedTool",
                    description: "Isolated tool",
                    parameters: { type: "object", properties: {} },
                  },
                },
                handler: () => ({ success: true }),
              },
            ],
          }),
      },
    ]);

    await manager.initialize();

    const receivedHost = receivedHosts[0];
    if (!receivedHost) throw new Error("Isolated extension did not initialize");
    expect(receivedHost?.capabilities).toEqual(new Set(["storage"]));
    expect(receivedHost?.storage).toBeDefined();
    expect(receivedHost?.notifications).toBeUndefined();
    expect(receivedHost?.ipc).toBeUndefined();
    expect(receivedHost?.logger).toBeUndefined();
    await manager.destroy();
  });

  it("discovers a configurable OAuth built-in and activates it after configuration", async () => {
    let values: Record<string, string | number | boolean> | null = null;
    let receivedOAuth = false;
    let receivedConfig = false;
    const configSchema = {
      clientId: {
        type: "string" as const,
        label: "Client ID",
        required: true,
      },
    };
    const oauth = {
      provider: "example",
      authorizationUrl: "https://accounts.example.com/authorize",
      tokenUrl: "https://accounts.example.com/token",
      scopes: ["playback"],
      clientIdConfigKey: "clientId",
      pkce: true as const,
    };
    const configurableHostData: ExtensionHostDataStore = {
      ...hostData,
      loadConfig: async () => values,
      saveConfig: async (_extensionId, _schema, next) => {
        values = structuredClone(next);
      },
    };
    const manager = createManager(
      undefined,
      [
        {
          descriptor: descriptor("oauth-built-in", ["tools"], {
            name: "OAuth built-in",
            requiredCapabilities: ["oauth", "config"],
            configSchema,
            oauth,
          }),
          createExtension: () =>
            createExtension({
              id: "oauth-built-in",
              name: "OAuth built-in",
              version: "1.0.0",
              requiredCapabilities: ["oauth", "config"],
              onInitialize: (_context, environment) => {
                receivedOAuth = Boolean(environment.oauth);
                receivedConfig = Boolean(environment.config);
              },
              tools: [
                {
                  definition: {
                    type: "function",
                    function: {
                      name: "oauthTool",
                      description: "OAuth tool",
                      parameters: { type: "object", properties: {} },
                    },
                  },
                  handler: () => ({ success: true }),
                },
              ],
            }),
        },
      ],
      undefined,
      configurableHostData,
    );

    await manager.initialize();
    expect(manager.getAvailableExtensions()).toHaveLength(0);
    expect(manager.getDiscoveredExtensions()).toMatchObject([
      { id: "oauth-built-in", hasConfigSchema: true, hasOAuth: true },
    ]);

    await manager.setConfigValues("oauth-built-in", {
      clientId: "client-id",
    });
    expect(manager.getAvailableExtensions()).toMatchObject([
      { id: "oauth-built-in", hasConfigSchema: true, hasOAuth: true },
    ]);
    expect(receivedOAuth).toBe(true);
    expect(receivedConfig).toBe(true);
    await manager.destroy();
  });
});

it.each(["disable", "destroy"])(
  "serializes overlapping loads before %s",
  async (operation) => {
    let activations = 0;
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const manager = createManager(undefined, [
      {
        descriptor: descriptor("queued", ["tools"], {
          canDisable: true,
          name: "Queued",
        }),
        createExtension: () =>
          createExtension({
            id: "queued",
            name: "Queued",
            version: "1.0.0",
            tools: [
              {
                definition: {
                  type: "function",
                  function: {
                    name: "queuedTool",
                    description: "Test",
                    parameters: { type: "object", properties: {} },
                  },
                },
                handler: () => ({ success: true }),
              },
            ],
            onInitialize: async () => {
              if (++activations > 1) {
                entered.resolve();
                await release.promise;
              }
            },
          }),
      },
    ]);
    await manager.initialize();
    await manager.unloadPackage("@example/queued");
    const first = manager.loadPackage("@example/queued");
    await entered.promise;
    const second = manager.loadPackage("@example/queued");
    const terminal =
      operation === "disable"
        ? manager.setDisabledExtensions(["queued"])
        : manager.destroy();
    release.resolve();
    const results = await Promise.all([first, second]);
    await terminal;
    expect(results.every((result) => result.success)).toBe(true);
    expect(activations).toBe(2);
    if (operation === "disable")
      expect(manager.getDisabledExtensions()).toEqual(["queued"]);
    else
      await expect(manager.loadPackage("@example/queued")).rejects.toThrow(
        "shutting down",
      );
    expect(manager.getAvailableExtensions()).toEqual([]);
    expect(manager.getTools()).toEqual([]);
    await manager.destroy();
  },
);

it("recovers legacy focus, isolates invalid data, and retries without restarting chat", async () => {
  const root = await mkdtemp(join(tmpdir(), "lumen-recovery-"));
  const storage = new ExtensionStorage(root);
  const tasks = storage.forExtension("tasks");
  const notes = storage.forExtension("notes");
  const keep = { id: "keep", text: "Keep me", status: "todo", createdAt: 1 };
  const create = () =>
    createManager(undefined, contractFixtures, undefined, undefined, [], root);
  let manager = create();
  try {
    await tasks.write("tasks", "state", {
      tasks: [keep],
      activeTaskId: "gone",
      isExpanded: true,
    });
    await notes.write("notes", "state", { broken: true });
    await manager.initialize();
    expect(await tasks.read("tasks", "state")).toEqual({
      tasks: [keep],
      activeTaskId: null,
      isExpanded: true,
    });
    expect(manager.getAllSlots()).toHaveLength(10);
    expect(
      manager.getDiscoveredExtensions().find((e) => e.id === "notes")
        ?.activationFailed,
    ).toBe(true);
    await expect(manager.retryExtension("notes")).rejects.toThrow(
      "Still unavailable",
    );
    expect(await notes.read("notes", "state")).toEqual({ broken: true });
    await notes.write("notes", "state", { notes: [] });
    await manager.retryExtension("notes");
    expect(manager.getAllSlots()).toHaveLength(11);
    await expect(manager.retryExtension("notes")).rejects.toThrow(
      "not awaiting",
    );
    await manager.executeTool("updateTaskStatus", {
      taskId: "keep",
      status: "done",
    });
    expect(
      (await manager.executeTool("setActiveTask", { taskId: "keep" })).success,
    ).toBe(false);
    await manager.executeTool(
      "clearCompletedTasks",
      {},
      {
        exchanges: [
          {
            request: {
              kind: "approval",
              message: "Remove every completed task?",
              details: [],
              canRemember: false,
            },
            response: { action: "approve", remember: false },
          },
        ],
      },
    );
    await manager.destroy();
    manager = create();
    await manager.initialize();
    expect(await manager.executeTool("listTasks", {})).toMatchObject({
      success: true,
      data: { tasks: [], activeTaskId: null },
    });
  } finally {
    await manager.destroy();
    await rm(root, { recursive: true, force: true });
  }
});

it("offers only the requested device facts through the host boundary", async () => {
  const hosts: ExtensionHostEnvironment[] = [];
  const manager = createManager(undefined, [
    {
      descriptor: descriptor("reader", ["tools"], {
        name: "Reader",
        requiredCapabilities: ["lifecycle"],
        optionalCapabilities: ["connectivity"],
      }),
      createExtension: () =>
        createExtension({
          id: "reader",
          name: "Reader",
          version: "1.0.0",
          requiredCapabilities: ["lifecycle"],
          optionalCapabilities: ["connectivity"],
          tools: [
            {
              definition: {
                type: "function",
                function: {
                  name: "read_link",
                  description: "Read link",
                  parameters: { type: "object", properties: {} },
                },
              },
              handler: () => ({ success: true }),
            },
          ],
          onInitialize: async (_context, host) => {
            hosts.push(host);
          },
        }),
    },
  ]);
  try {
    await manager.initialize();
    expect(hosts[0]?.capabilities).toEqual(
      new Set(["lifecycle", "connectivity"]),
    );
    expect(hosts[0]?.connectivity?.getSnapshot()).toEqual({
      link: "unknown",
      cost: "unknown",
    });
    expect(hosts[0]?.lifecycle?.getSnapshot().phase).toBe("running");
    expect(hosts[0]?.power).toBeUndefined();
    expect(hosts[0]?.appWindow).toBeUndefined();
  } finally {
    await manager.destroy();
  }
});

it("removes disabled companions, drops their summaries and restores only durable progress", async () => {
  const root = await mkdtemp(join(tmpdir(), "lumen-companions-"));
  const manager = createManager(
    undefined,
    contractFixtures,
    undefined,
    undefined,
    [],
    root,
  );
  try {
    await manager.initialize();
    const habits = target(manager, "habits.main");
    expect(
      await manager.executeSlotAction(habits, {
        actionType: "entry-submit",
        actionId: "new-habit",
        payload: "Read a page",
      }),
    ).toMatchObject({ success: true });
    const panel = manager.getSlotState(habits)?.panel;
    const checkId = panel?.type === "list" ? panel.items?.[0]?.id : undefined;
    if (!checkId) throw new Error("Missing check-in");
    for (const done of [true, false, true])
      expect(
        (await manager.executeTool("check_habit", { id: checkId, done }))
          .success,
      ).toBe(true);
    expect(await manager.executeTool("get_garden", {})).toMatchObject({
      data: { growth: 1 },
    });
    expect(manager.getSlotState(habits)?.panel.status?.tone).toBe("success");
    const briefing = () =>
      manager.getSlotState(target(manager, "daily-briefing.main"))?.panel;
    expect(briefing()).toMatchObject({
      items: expect.arrayContaining([
        expect.objectContaining({ label: "Habits" }),
      ]),
    });
    await manager.setDisabledExtensions([
      "habits",
      "garden",
      "weather-companion",
    ]);
    expect(manager.getSlotState(habits)).toBeNull();
    expect(briefing()).toMatchObject({ items: [] });
    const finishTask = async () => {
      expect(
        (await manager.executeTool("addTask", { text: "Read a page" })).success,
      ).toBe(true);
      const card = target(manager, "tasks.main");
      const tasks = manager.getSlotState(card)?.panel;
      const task =
        tasks?.type === "list"
          ? tasks.sections?.find((section) => section.id === "active")?.items[0]
          : undefined;
      if (!task) throw new Error("No open task");
      expect(
        (
          await manager.executeTool("updateTaskStatus", {
            taskId: task.id,
            status: "done",
          })
        ).success,
      ).toBe(true);
    };
    await finishTask();
    await manager.setDisabledExtensions([
      "habits",
      "garden",
      "weather-companion",
      "daily-briefing",
    ]);
    for (const name of [
      "get_daily_briefing",
      "get_weather",
      "save_weather_city",
      "list_weather_cities",
      "remove_weather_city",
      "get_garden",
      "list_habits",
    ])
      expect(manager.getTools().some((t) => t.function.name === name)).toBe(
        false,
      );
    await manager.setDisabledExtensions([]);
    expect(await manager.executeTool("get_garden", {})).toMatchObject({
      data: { growth: 1 },
    });
    await finishTask();
    expect(await manager.executeTool("get_garden", {})).toMatchObject({
      data: { growth: 2 },
    });
    expect(await manager.executeTool("list_habits", {})).toMatchObject({
      data: { habits: [{ name: "Read a page", checked: true }] },
    });
    expect(
      await manager.executeTool("add_habit", {
        name: "Gym",
        schedule: ["monday", "wednesday", "friday"],
      }),
    ).toMatchObject({
      success: true,
      data: { name: "Gym", schedule: ["monday", "wednesday", "friday"] },
    });
    expect(await manager.executeTool("list_weather_cities", {})).toMatchObject({
      success: true,
      data: { cities: [], unit: "C", alerts: false },
    });
    expect(
      await manager.executeTool(
        "remove_weather_city",
        { city: "Paris" },
        { background: true },
      ),
    ).toMatchObject({
      status: "input-required",
      request: {
        kind: "approval",
        message: "Remove “Paris” from your saved cities?",
      },
    });
    expect(
      (
        await manager.executeSlotAction(habits, {
          actionType: "entry-submit",
          actionId: "new-habit",
          payload: "Too late",
        })
      ).success,
    ).toBe(false);
  } finally {
    await manager.destroy();
    await rm(root, { recursive: true, force: true });
  }
});
