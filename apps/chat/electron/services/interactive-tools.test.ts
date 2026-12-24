import {
  noAttachments,
  noMaterials,
  textDraft,
} from "../test-support/messages.js";
import { afterEach, describe, expect, it } from "bun:test";
import {
  createExtension,
  createSlotState,
  type ExtensionTool,
  type ExtensionView,
  type SlotStateStore,
} from "@vokality/ragdoll-extensions";
import { isToolExecution, isConversationView } from "../domain/conversation.js";
import type { ConversationInputItem } from "../../shared/tool-input.js";
import type {
  ConversationItem,
  ConversationViewChange,
} from "../../shared/conversation.js";
import type { ToolActivity } from "../../shared/extensions.js";
import { defineBuiltInExtension } from "../built-in-extensions.js";
import { configuredAgent } from "../test-support/configured-agent.js";
import { createInMemoryStorageRepository } from "../test-support/in-memory-storage-repository.js";
import { createTestExtensionManager } from "../test-support/test-extension-manager.js";
import {
  ToolCallingAgentRunner,
  type AgentResponseRequest,
  type ModelInput,
  type ResponseRound,
} from "./agent-service.js";
import { ChatApplicationService } from "./chat-application-service.js";
import { ConversationEventService } from "./conversation-event-service.js";
import { ConversationViewService } from "./conversation-view-service.js";
import type {
  BuiltInExtensionDefinition,
  ExtensionManager,
} from "./extension-manager.js";
import { ToolActivityService } from "./tool-activity-service.js";
import { ToolHistoryService } from "./tool-history-service.js";

type Storage = ReturnType<typeof createInMemoryStorageRepository>;
const events = { streamingText: () => {}, streamEnded: () => {} };
const running: { chat: ChatApplicationService; manager: ExtensionManager }[] =
  [];
afterEach(async () => {
  for (const { chat, manager } of running.splice(0)) {
    await chat.destroy();
    await manager.destroy();
  }
});

const tool = (
  name: string,
  handler: ExtensionTool["handler"],
  options: Pick<ExtensionTool, "effect" | "confirmation" | "validate"> = {},
): ExtensionTool => ({
  definition: {
    type: "function",
    function: {
      name,
      description: name,
      parameters: { type: "object", properties: {} },
    },
  },
  handler,
  ...options,
});

/** Lets the model decide about something an extension reported. */
async function runEvent({
  storage,
  chat,
}: Awaited<ReturnType<typeof startApp>>) {
  await new ConversationEventService(storage, {
    createId: () => crypto.randomUUID(),
    now: Date.now,
  }).publish("demo", {
    type: "demo.changed",
    payload: {},
    turnPolicy: "start-turn",
  });
  await chat.schedulePendingEventTurns();
}

function call(name: string, args: Record<string, unknown> = {}): ResponseRound {
  return {
    output: [
      {
        type: "function_call",
        call_id: `call-${name}`,
        name,
        arguments: JSON.stringify(args),
      },
    ],
  };
}

/** The app from the agent loop down to storage, with a scripted model. */
async function startApp(
  extension: { tools: ExtensionTool[]; views?: ExtensionView[] },
  replies: (ResponseRound | string)[],
  storage: Storage = createInMemoryStorageRepository(),
  builtInExtensions: readonly BuiltInExtensionDefinition[] = [],
) {
  const manager = createTestExtensionManager({ builtInExtensions });
  await manager.initialize();
  await manager.getRegistry().register(
    createExtension({
      id: "demo",
      name: "Demo",
      version: "1.0.0",
      ...extension,
    }),
    { host: { capabilities: new Set() } },
  );
  const activities: (ToolActivity | null)[] = [];
  const activity = new ToolActivityService((next) => activities.push(next));
  const requests: ModelInput[][] = [];
  const respond = async ({ input, events: turn }: AgentResponseRequest) => {
    requests.push([...input]);
    const reply = replies.shift();
    if (reply === undefined) throw new Error("Unexpected model request");
    if (typeof reply !== "string") return reply;
    const message = { content: reply, phase: "final_answer" as const };
    await turn?.onMessage(message);
    return {
      output: [
        { type: "message" as const, role: "assistant" as const, ...message },
      ],
    };
  };
  const projections: ConversationItem[][] = [];
  const chat = new ChatApplicationService(
    storage,
    noMaterials,
    configuredAgent(
      new ToolCallingAgentRunner(
        manager,
        {
          model: "test",
          reasoningEffort: "low",
          maxOutputTokens: 100,
          maxToolRounds: 4,
          systemPrompt: "",
        },
        { create: () => ({ respond }) },
        new ToolHistoryService(storage),
        noAttachments,
        activity,
      ),
    ),
    (conversation) => projections.push(conversation),
    (error) => {
      throw error;
    },
  );
  running.push({ chat, manager });
  const question = async (): Promise<ConversationInputItem> => {
    const item = (await chat.getConversation()).find(
      (candidate): candidate is ConversationInputItem =>
        "kind" in candidate &&
        candidate.kind === "input" &&
        !candidate.response,
    );
    if (!item) throw new Error("No open question");
    return item;
  };
  return {
    storage,
    manager,
    chat,
    requests,
    projections,
    activities,
    activity,
    question,
  };
}

function executions(storage: Storage) {
  return storage.snapshot().conversation.filter(isToolExecution);
}

describe("tool context", () => {
  it("stops a running handler and reports its progress until then", async () => {
    const started = Promise.withResolvers<AbortSignal>();
    const { chat, activity, manager } = await startApp(
      {
        tools: [
          tool("import_notes", async (_args, { signal, reportProgress }) => {
            reportProgress({ current: 2, total: 5, label: "2 of 5 notes" });
            started.resolve(signal);
            await new Promise((_resolve, reject) =>
              signal.addEventListener("abort", () => reject(signal.reason), {
                once: true,
              }),
            );
            return { success: true };
          }),
        ],
      },
      [call("import_notes")],
    );
    const description = manager.getToolActivity("import_notes");
    const turn = chat.sendMessage(textDraft("Import my notes"), events);
    const signal = await started.promise;
    expect(signal.aborted).toBe(false);
    // Short calls never show, so wait for this one to appear.
    for (let i = 0; i < 100 && !activity.snapshot(); i++) await Bun.sleep(10);
    expect(description).toBeDefined();
    expect(activity.snapshot()).toMatchObject({
      progress: { current: 2, total: 5, label: "2 of 5 notes" },
    });
    chat.cancelActiveTurn();
    expect(await turn).toEqual({ success: true });
    expect(signal.aborted).toBe(true);
    expect(activity.snapshot()).toBeNull();
  });
});

describe("questions from tools", () => {
  const schedule = (seen: unknown[]) =>
    tool("schedule", async (_args, { input }) => {
      if (!input)
        return {
          success: false,
          inputRequired: {
            message: "Which day?",
            fields: { day: { type: "string", label: "Day", required: true } },
            state: { draft: "Dentist" },
          },
        };
      seen.push(input);
      return { success: true, data: { day: input.values.day } };
    });

  it("waits for an answer across a restart, then finishes the same call", async () => {
    const seen: unknown[] = [];
    const first = await startApp({ tools: [schedule(seen)] }, [
      call("schedule"),
    ]);
    expect(
      await first.chat.sendMessage(textDraft("Book the dentist"), events),
    ).toEqual({
      success: true,
    });
    const asked = await first.question();
    expect(asked).toMatchObject({
      request: { kind: "form", message: "Which day?" },
    });
    // The user sees the question, not the tool's private progress.
    expect(JSON.stringify(first.projections)).not.toContain("draft");

    const restarted = await startApp(
      { tools: [schedule(seen)] },
      ["Booked for Friday."],
      createInMemoryStorageRepository(first.storage.snapshot()),
    );
    const { executionId, index } = await restarted.question();
    const target = { executionId, index };
    expect(
      await restarted.chat.answerQuestion(
        target,
        { action: "submit", values: { day: "  " } },
        events,
      ),
    ).toMatchObject({ success: false, error: "Day is required" });
    expect(await restarted.question()).toEqual(asked);

    const answer = { action: "submit", values: { day: "Friday" } } as const;
    expect(await restarted.chat.answerQuestion(target, answer, events)).toEqual(
      { success: true },
    );
    expect(seen).toEqual([
      { values: { day: "Friday" }, state: { draft: "Dentist" } },
    ]);
    expect(executions(restarted.storage)).toHaveLength(1);
    expect(JSON.stringify(restarted.requests[0])).toContain("Friday");
    expect(await restarted.chat.getConversation()).toMatchObject([
      { content: "Book the dentist" },
      { kind: "input", response: answer },
      { content: "Booked for Friday." },
    ]);
    expect(
      await restarted.chat.answerQuestion(target, answer, events),
    ).toMatchObject({ success: false });
    expect(seen).toHaveLength(1);
  });

  it("asks again when the tool can't use an answer", async () => {
    const ask = (message: string) =>
      ({
        success: false,
        inputRequired: {
          message,
          fields: { time: { type: "time", label: "Time", required: true } },
        },
      }) as const;
    const app = await startApp(
      {
        tools: [
          tool("remind", (_args, { input }) =>
            !input
              ? ask("What time?")
              : input.values.time === "09:00"
                ? ask("That time has already passed.")
                : { success: true, data: input.values },
          ),
        ],
      },
      [call("remind"), "I'll remind you."],
    );
    await app.chat.sendMessage(textDraft("Remind me"), events);
    const submit = async (time: string) => {
      const { executionId, index } = await app.question();
      return app.chat.answerQuestion(
        { executionId, index },
        { action: "submit", values: { time } },
        events,
      );
    };
    expect(await submit("09:00")).toEqual({ success: true });
    expect((await app.question()).request.message).toContain("already passed");
    expect(await submit("9 pm")).toMatchObject({ success: false });
    expect(await submit("21:00")).toEqual({ success: true });
    expect(executions(app.storage)).toMatchObject([
      {
        outcome: {
          status: "completed",
          result: { success: true, data: { time: "21:00" } },
        },
      },
    ]);
  });

  it("drops an open question when the user sends a message instead", async () => {
    const seen: unknown[] = [];
    const app = await startApp({ tools: [schedule(seen)] }, [
      call("schedule"),
      "No problem.",
    ]);
    await app.chat.sendMessage(textDraft("Book the dentist"), events);
    const { executionId, index } = await app.question();
    await app.chat.sendMessage(textDraft("Never mind"), events);
    await expect(app.question()).rejects.toThrow("No open question");
    expect(JSON.stringify(app.requests.at(-1))).toContain(
      "sent a message instead",
    );
    expect(
      await app.chat.answerQuestion(
        { executionId, index },
        { action: "submit", values: { day: "Friday" } },
        events,
      ),
    ).toMatchObject({ success: false });
    expect(seen).toEqual([]);
  });

  it("fails a call whose question cannot be shown", async () => {
    const app = await startApp(
      {
        tools: [
          tool("ask", async () => ({
            success: false,
            inputRequired: {
              message: "Which key?",
              fields: { key: { type: "string", label: "Key", secret: true } },
            },
          })),
        ],
      },
      [call("ask"), "I couldn't ask."],
    );
    await app.chat.sendMessage(textDraft("Ask me"), events);
    await expect(app.question()).rejects.toThrow("No open question");
    expect(executions(app.storage)[0]?.outcome).toMatchObject({
      status: "completed",
      result: {
        success: false,
        error: expect.stringContaining("inputRequired.fields.key"),
      },
    });
  });

  it("continues the reply with what the answered call showed and nothing newer", async () => {
    const storage = createInMemoryStorageRepository();
    const app = await startApp(
      {
        tools: [
          tool(
            "archive",
            async () => {
              await storage.update((draft) => {
                draft.conversation.push({
                  kind: "extension-event",
                  id: "later",
                  extensionId: "demo",
                  type: "demo.later",
                  payload: {},
                  turnPolicy: "record-only",
                  occurredAt: 1,
                });
              });
              return { success: true, view: { id: "archive", params: null } };
            },
            { effect: "destructive" },
          ),
        ],
        views: [
          { id: "archive", label: "Archive", icon: "star", open: () => null },
        ],
      },
      [call("archive"), "Archived."],
      storage,
    );
    await app.chat.sendMessage(textDraft("Archive it"), events);
    const { executionId, index } = await app.question();
    await app.chat.answerQuestion(
      { executionId, index },
      { action: "approve", remember: false },
      events,
    );
    const [, resumed = []] = app.requests;
    expect(resumed).toHaveLength(3);
    const output = resumed.at(-1);
    if (output?.type !== "function_call_output")
      throw new Error("Missing output");
    expect(JSON.parse(output.output)).toMatchObject({
      success: true,
      shownToUser: "Archive",
      userAnswers: [{ answer: "approve" }],
    });
  });

  it("records an unknown outcome when an approved call never finishes", async () => {
    const tools = [
      tool("wipe", async () => ({ success: true }), { effect: "destructive" }),
    ];
    const app = await startApp({ tools }, [call("wipe"), "Checking."]);
    await app.chat.sendMessage(textDraft("Wipe it"), events);
    const { executionId, index } = await app.question();
    const interrupted = Promise.withResolvers<Storage>();
    app.manager.executeTool = async () => {
      interrupted.resolve(
        createInMemoryStorageRepository(app.storage.snapshot()),
      );
      return { success: true };
    };
    await app.chat.answerQuestion(
      { executionId, index },
      { action: "approve", remember: false },
      events,
    );
    const crashed = await startApp(
      { tools },
      ["I'm not sure that finished."],
      await interrupted.promise,
    );
    await crashed.chat.sendMessage(textDraft("Did it work?"), events);
    expect(JSON.stringify(crashed.requests[0])).toContain(
      "The action may have completed",
    );
  });
});

describe("destructive tools", () => {
  const setup = (replies: (ResponseRound | string)[], deleted: unknown[]) =>
    startApp(
      {
        tools: [
          tool(
            "delete_note",
            async (args) => {
              deleted.push(args.title);
              return { success: true };
            },
            {
              effect: "destructive",
              confirmation: ({ title }) => `Delete “${String(title)}”?`,
            },
          ),
        ],
      },
      replies,
    );

  it("runs only after the user allows it", async () => {
    const deleted: unknown[] = [];
    const app = await setup(
      [call("delete_note", { title: "Groceries" }), "Deleted."],
      deleted,
    );
    await app.chat.sendMessage(textDraft("Delete groceries"), events);
    expect(deleted).toEqual([]);
    const { executionId, index, request } = await app.question();
    expect(request).toEqual({
      kind: "approval",
      message: "Delete “Groceries”?",
      details: [{ label: "Title", value: "Groceries" }],
      canRemember: false,
    });
    await app.chat.answerQuestion(
      { executionId, index },
      { action: "approve", remember: true },
      events,
    );
    expect(deleted).toEqual(["Groceries"]);
    expect(await app.chat.getConversation()).toMatchObject([
      {},
      { response: { action: "approve", remember: false } },
      { content: "Deleted." },
    ]);
  });

  it("asks in plain words when the tool has no question of its own", async () => {
    const app = await startApp(
      {
        tools: [
          tool("delete_note", async () => ({ success: true }), {
            effect: "destructive",
          }),
        ],
      },
      [call("delete_note", { title: "Groceries" })],
    );
    await app.chat.sendMessage(textDraft("Delete groceries"), events);
    expect((await app.question()).request).toMatchObject({
      message: expect.stringMatching(/^Allow .+ to run “Delete note”\?$/),
    });
  });

  it("doesn't show the ID of an item the question already names", async () => {
    const app = await setup(
      [
        call("delete_note", {
          title: "Groceries",
          noteId: "5f021e68-26a1-4312-8cbc-351c588c1ada",
        }),
      ],
      [],
    );
    await app.chat.sendMessage(textDraft("Delete groceries"), events);
    expect((await app.question()).request).toMatchObject({
      details: [{ label: "Title", value: "Groceries" }],
    });
  });

  it("reports invalid arguments instead of asking about them", async () => {
    const app = await startApp(
      {
        tools: [
          tool("delete_note", async () => ({ success: true }), {
            effect: "destructive",
            validate: () => ({ valid: false, error: "Title is required" }),
          }),
        ],
      },
      [call("delete_note"), "Which note?"],
    );
    await app.chat.sendMessage(textDraft("Delete it"), events);
    await expect(app.question()).rejects.toThrow("No open question");
    expect(executions(app.storage)[0]?.outcome).toMatchObject({
      result: { success: false, error: "Title is required" },
    });
  });

  it("does not run or ask while the user is not in a conversation turn", async () => {
    const deleted: unknown[] = [];
    const app = await setup(
      [call("delete_note", { title: "Groceries" }), call("lumen_event_silent")],
      deleted,
    );
    await runEvent(app);
    expect(deleted).toEqual([]);
    await expect(app.question()).rejects.toThrow("No open question");
    expect(JSON.stringify(app.requests.at(-1))).toContain(
      "not run because it needs the user",
    );
  });

  it("deletes from a built-in extension only in a turn the user started", async () => {
    const deleted: unknown[] = [];
    const builtIn = defineBuiltInExtension(
      {
        name: "@example/built-in",
        version: "1.0.0",
        ragdollExtension: {
          id: "built-in",
          name: "Built in",
          description: "A built-in extension",
          entry: "./index.js",
          capabilities: ["tools"],
          requiredCapabilities: [],
          optionalCapabilities: [],
          canDisable: false,
        },
      },
      () =>
        createExtension({
          id: "built-in",
          name: "Built in",
          version: "1.0.0",
          tools: [
            tool(
              "delete_task",
              async ({ title }) => {
                deleted.push(title);
                return { success: true };
              },
              { effect: "destructive" },
            ),
          ],
        }),
    );
    const app = await startApp(
      { tools: [tool("noop", async () => ({ success: true }))] },
      [
        call("delete_task", { title: "Groceries" }),
        "Deleted.",
        call("delete_task", { title: "Rent" }),
        call("lumen_event_silent"),
      ],
      createInMemoryStorageRepository(),
      [builtIn],
    );
    await app.chat.sendMessage(textDraft("Delete groceries"), events);
    expect(deleted).toEqual(["Groceries"]);
    await runEvent(app);
    expect(deleted).toEqual(["Groceries"]);
    expect(JSON.stringify(app.requests.at(-1))).toContain(
      "not run because it needs the user",
    );
  });

  it("never runs when the user declines", async () => {
    const deleted: unknown[] = [];
    const app = await setup(
      [call("delete_note", { title: "Groceries" }), "I left it alone."],
      deleted,
    );
    await app.chat.sendMessage(textDraft("Delete groceries"), events);
    const { executionId, index } = await app.question();
    await app.chat.answerQuestion(
      { executionId, index },
      { action: "decline" },
      events,
    );
    expect(deleted).toEqual([]);
    expect(executions(app.storage)[0]?.outcome).toMatchObject({
      status: "completed",
      result: { success: false },
    });
  });
});

describe("conversation views", () => {
  it("reopens a saved view after a restart and keeps it live", async () => {
    const stores = new Map<string, ReturnType<typeof counter>>();
    const clicks: string[] = [];
    function counter(name: string) {
      return createSlotState(
        {
          badge: null,
          visible: true,
          panel: {
            type: "list" as const,
            title: name,
            items: [
              { id: "one", label: "One", onClick: () => clicks.push(name) },
            ],
          },
        },
        () => undefined,
      );
    }
    const views: ExtensionView[] = [
      {
        id: "counter",
        label: "Counter",
        icon: "star",
        open: (params): SlotStateStore | null => {
          if (typeof params !== "string" || params === "deleted") return null;
          const store = counter(params);
          stores.set(params, store);
          return store;
        },
      },
    ];
    const tools = [
      tool("show_counter", async () => ({
        success: true,
        view: { id: "counter", params: "Water" },
      })),
    ];
    const first = await startApp({ tools, views }, [
      call("show_counter"),
      "Here it is.",
    ]);
    await first.chat.sendMessage(textDraft("Show my counter"), events);
    const shown = (await first.chat.getConversation())[1];
    expect(shown).toMatchObject({
      kind: "view",
      type: "extension",
      label: "Counter",
      icon: "star",
    });
    if (!shown) throw new Error("Missing view");

    const storage = createInMemoryStorageRepository(first.storage.snapshot());
    const { manager } = await startApp({ tools, views }, [], storage);
    const changes: ConversationViewChange[] = [];
    const panels = new ConversationViewService(
      storage,
      manager,
      (change) => changes.push(change),
      { debug() {}, info() {}, warn() {}, error() {} },
    );
    expect(await panels.getState(shown.id)).toMatchObject({
      panel: { title: "Water", items: [{ id: "one", canClick: true }] },
    });
    expect(
      await panels.execute(shown.id, {
        actionType: "item-click",
        actionId: "one",
      }),
    ).toEqual({ success: true });
    expect(clicks).toEqual(["Water"]);

    const store = stores.get("Water");
    store?.setBadge(3);
    expect(changes.at(-1)).toMatchObject({ id: shown.id, state: { badge: 3 } });

    await manager.getRegistry().unregister("demo");
    panels.extensionChanged("demo");
    expect(await panels.getState(shown.id)).toBeNull();
    expect(changes.at(-1)).toEqual({ id: shown.id, state: null });
    expect(
      await panels.execute(shown.id, {
        actionType: "item-click",
        actionId: "one",
      }),
    ).toMatchObject({ success: false });

    changes.length = 0;
    panels.retain([]);
    store?.setBadge(4);
    expect(changes).toEqual([]);
    expect(await panels.getState(crypto.randomUUID())).toBeNull();
    panels.destroy();
  });

  it("waits for the newest attempt when an extension restarts while its view opens", async () => {
    const id = crypto.randomUUID();
    const storage = createInMemoryStorageRepository({
      conversation: [
        {
          id,
          kind: "view",
          executionId: "execution",
          createdAt: 0,
          label: "Counter",
          source: {
            type: "extension",
            extensionId: "demo",
            viewId: "counter",
            icon: "star",
            params: null,
          },
        },
      ],
    });
    const store = (title: string) =>
      createSlotState(
        {
          badge: null,
          visible: true,
          panel: { type: "list" as const, title },
        },
        () => undefined,
      );
    for (const lateFirst of [false, true]) {
      const attempts: ((store: SlotStateStore) => void)[] = [];
      const panels = new ConversationViewService(
        storage,
        { openView: () => new Promise((resolve) => attempts.push(resolve)) },
        () => {},
        { debug() {}, info() {}, warn() {}, error() {} },
      );
      const state = panels.getState(id);
      while (attempts.length < 1) await Bun.sleep(1);
      panels.extensionChanged("demo");
      const [first, second] = attempts;
      const answers = [
        () => first?.(store("Stopped")),
        () => second?.(store("Running")),
      ];
      for (const answer of lateFirst ? answers.reverse() : answers) {
        answer();
        await Bun.sleep(1);
      }
      expect((await state)?.panel.title).toBe("Running");
      expect((await panels.getState(id))?.panel.title).toBe("Running");
      panels.destroy();
    }
  });

  it("shows a view opened while handling an event", async () => {
    const app = await startApp(
      {
        tools: [
          tool("show", async () => ({
            success: true,
            view: { id: "status", params: null },
          })),
        ],
        views: [
          { id: "status", label: "Status", icon: "star", open: () => null },
        ],
      },
      [call("show"), call("lumen_event_silent")],
    );
    await runEvent(app);
    expect(app.projections.at(-1)).toMatchObject([
      { kind: "view", label: "Status" },
    ]);
  });

  it("saves the result when a view's data is too large to keep", async () => {
    const app = await startApp(
      {
        tools: [
          tool("show", async () => ({
            success: true,
            view: { id: "big", params: "x".repeat(30_000) },
          })),
        ],
        views: [{ id: "big", label: "Big", icon: "star", open: () => null }],
      },
      [call("show"), "Done."],
    );
    expect(await app.chat.sendMessage(textDraft("Show"), events)).toEqual({
      success: true,
    });
    const { conversation } = app.storage.snapshot();
    expect(conversation.some(isConversationView)).toBe(false);
    expect(executions(app.storage)[0]?.outcome).toMatchObject({
      status: "completed",
      result: { success: true },
    });
  });
});
