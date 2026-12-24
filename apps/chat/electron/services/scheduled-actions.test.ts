import { afterEach, expect, it, setSystemTime } from "bun:test";
import {
  createExtension,
  createHostContext,
  formatTime,
  type ExtensionTool,
  type NotificationRequest,
} from "@vokality/ragdoll-extensions";
import type { ConversationInputItem } from "../../shared/tool-input.js";
import { isScheduledRun, isToolExecution } from "../domain/conversation.js";
import { configuredAgent } from "../test-support/configured-agent.js";
import {
  createInMemoryStorageRepository,
  type InMemoryStorageRepository,
} from "../test-support/in-memory-storage-repository.js";
import {
  noAttachments,
  noMaterials,
  textDraft,
} from "../test-support/messages.js";
import { createTestExtensionManager } from "../test-support/test-extension-manager.js";
import {
  ToolCallingAgentRunner,
  type AgentResponseRequest,
  type ModelInput,
  type ResponseRound,
} from "./agent-service.js";
import { ChatApplicationService } from "./chat-application-service.js";
import { ScheduledActionService } from "./scheduled-action-service.js";
import { ScheduledActionToolService } from "./scheduled-action-tool-service.js";
import { ToolHistoryService } from "./tool-history-service.js";

const running: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const stop of running.splice(0)) await stop();
  setSystemTime();
});

const settle = () => Bun.sleep(1);
const events = { streamingText: () => {}, streamEnded: () => {} };
// A Wednesday.
const morning = () => setSystemTime(new Date("2026-12-23T09:00"));
const flight = {
  title: "Check the flight price",
  instructions:
    "Look up BA117 on 4 January. It was £412 today. Say if it fell.",
};

type Reply = ResponseRound | string | Error;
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
const respond = (content: string) => call("lumen_event_respond", { content });

const tool = (
  name: string,
  effect: ExtensionTool["effect"],
  handler: ExtensionTool["handler"],
): ExtensionTool => ({
  definition: {
    type: "function",
    function: {
      name,
      description: name,
      parameters: { type: "object", properties: {} },
    },
  },
  effect,
  handler,
});

/** Lumen from the agent loop down to storage, with a scripted model and clock. */
async function startLumen(
  replies: Reply[],
  storage: InMemoryStorageRepository = createInMemoryStorageRepository(),
) {
  const timers = new Map<symbol, { callback: () => void; at: number }>();
  const context = createHostContext((error) => {
    throw error;
  });
  const manager = createTestExtensionManager();
  await manager.initialize();
  const ran: string[] = [];
  const record = (name: string) => async () => {
    ran.push(name);
    return { success: true };
  };
  await manager.getRegistry().register(
    createExtension({
      id: "demo",
      name: "Demo",
      version: "1.0.0",
      tools: [
        tool("save_note", "write", record("save_note")),
        tool("delete_note", "destructive", record("delete_note")),
        tool("read_price", "read", async () => ({
          success: false,
          error: "No price yet",
        })),
      ],
    }),
    { host: { capabilities: new Set() } },
  );
  const notifications: NotificationRequest[] = [];
  const failures: string[] = [];
  const requests: ModelInput[][] = [];
  let ready = true;
  let changes = 0;

  const actions = new ScheduledActionService(
    storage,
    {
      lifecycle: context.signals.lifecycle,
      timers: {
        setTimeout: (callback, delay) => {
          const handle = Symbol("timer");
          timers.set(handle, { callback, at: Date.now() + delay });
          return handle;
        },
        clearTimeout: (handle) => {
          if (typeof handle === "symbol") timers.delete(handle);
        },
        setInterval: () => undefined,
        clearInterval() {},
      },
    },
    {
      startTurns: () => chat.schedulePendingEventTurns(),
      changed: () => {
        changes += 1;
      },
      notify: (request) => notifications.push(request),
      createId: () => crypto.randomUUID(),
    },
  );
  const tools = new ScheduledActionToolService(manager, actions);
  const session = {
    respond: async ({ input, events: turn }: AgentResponseRequest) => {
      requests.push([...input]);
      const reply = replies.shift();
      if (reply === undefined) throw new Error("Unexpected model request");
      if (reply instanceof Error) throw reply;
      if (typeof reply !== "string") return reply;
      const message = { content: reply, phase: "final_answer" as const };
      await turn?.onMessage(message);
      return {
        output: [
          { type: "message" as const, role: "assistant" as const, ...message },
        ],
      };
    },
  };
  const chat: ChatApplicationService = new ChatApplicationService(
    storage,
    noMaterials,
    configuredAgent(
      new ToolCallingAgentRunner(
        tools,
        {
          model: "test",
          reasoningEffort: "low",
          maxOutputTokens: 100,
          maxToolRounds: 4,
          systemPrompt: "",
        },
        { create: () => session },
        new ToolHistoryService(storage),
        noAttachments,
      ),
    ),
    () => {},
    (_error, failure) => {
      if (failure && isScheduledRun(failure.event))
        failures.push(actions.failed(failure.event, failure.dropped));
    },
    () => ready,
    actions,
  );
  await actions.start();
  await settle();
  const stop = async () => {
    actions.destroy();
    await chat.destroy();
  };
  running.push(async () => {
    await stop();
    await manager.destroy();
  });
  return {
    storage,
    actions,
    tools,
    chat,
    ran,
    requests,
    notifications,
    failures,
    timers,
    stop,
    changes: () => changes,
    online: (value: boolean) => {
      ready = value;
      return value ? chat.schedulePendingEventTurns() : undefined;
    },
    ask: (text: string) => chat.sendMessage(textDraft(text), events),
    advanceTo: async (local: string) => {
      const target = new Date(local).getTime();
      for (;;) {
        const [due] = [...timers].sort(([, a], [, b]) => a.at - b.at);
        if (!due || due[1].at > target) break;
        const [handle, timer] = due;
        setSystemTime(Math.max(timer.at, Date.now()));
        timers.delete(handle);
        timer.callback();
        await settle();
      }
      setSystemTime(target);
    },
    messages: () =>
      storage
        .snapshot()
        .conversation.flatMap((entry) =>
          "role" in entry && entry.role === "assistant" ? [entry.content] : [],
        ),
  };
}

const prompt = (requests: ModelInput[][]) => JSON.stringify(requests.at(-1));

it("does what the user asked for later, posts it and notifies them once", async () => {
  morning();
  const lumen = await startLumen([
    call("lumen_schedule_action", { ...flight, time: "09:00" }),
    `I’ll check again tomorrow at ${formatTime("09:00")}.`,
  ]);
  await lumen.ask("Can you check on that again tomorrow at 9?");
  expect(await lumen.actions.list()).toEqual([
    {
      id: expect.any(String),
      ...flight,
      when: `Tomorrow at ${formatTime("09:00")}`,
    },
  ]);
  // The model repeats the time the user will see in Settings.
  expect(prompt(lumen.requests)).toContain(
    `Tomorrow at ${formatTime("09:00")}`,
  );

  const later = await startLumen(
    [call("save_note"), respond("It fell to £380.\nI saved the details.")],
    lumen.storage,
  );
  await lumen.stop();
  await later.advanceTo("2026-12-24T08:59");
  expect(later.requests).toEqual([]);
  await later.advanceTo("2026-12-24T12:00");
  expect(later.ran).toEqual(["save_note"]);
  expect(JSON.stringify(later.requests[0])).toContain("It was £412 today");
  expect(JSON.stringify(later.requests[0])).not.toContain("running late");
  expect(later.messages().at(-1)).toStartWith("It fell to £380.");
  expect(later.notifications).toEqual([
    { title: flight.title, body: "It fell to £380." },
  ]);
  expect(await later.actions.list()).toEqual([]);
  expect(later.timers.size).toBe(0);
});

it("asks for a time before saving anything", async () => {
  morning();
  const { storage, chat, ask, actions, messages } = await startLumen([
    call("lumen_schedule_action", flight),
    "Done, tomorrow at 7.",
  ]);
  await ask("Check on that again later");
  expect(await actions.list()).toEqual([]);
  const question = (await chat.getConversation()).find(
    (item): item is ConversationInputItem =>
      "kind" in item && item.kind === "input",
  );
  if (!question) throw new Error("No question");
  expect(question.request).toMatchObject({
    message: "When should I do “Check the flight price”?",
    submitLabel: "Schedule",
  });
  await chat.answerQuestion(
    { executionId: question.executionId, index: question.index },
    {
      action: "submit",
      values: { date: "2026-12-24", time: "07:00", repeat: "weekly" },
    },
    events,
  );
  expect(storage.snapshot().scheduledActions[0]?.schedule).toEqual({
    date: "2026-12-24",
    time: "07:00",
    repeat: "weekly",
  });
  expect(messages().at(-1)).toBe("Done, tomorrow at 7.");
});

it("runs a missed repeat once, says it is late and moves on", async () => {
  morning();
  const storage = createInMemoryStorageRepository({
    scheduledActions: [
      {
        id: crypto.randomUUID(),
        ...flight,
        schedule: { date: "2026-12-23", time: "10:00", repeat: "daily" },
      },
    ],
  });
  setSystemTime(new Date("2026-12-26T18:00"));
  const lumen = await startLumen([respond("Late, but no change.")], storage);
  expect(lumen.requests).toHaveLength(1);
  expect(prompt(lumen.requests)).toContain(
    `due today at ${formatTime("10:00")}`,
  );
  expect(prompt(lumen.requests)).toContain("running late");
  expect((await lumen.actions.list())[0]?.when).toBe(
    `Tomorrow at ${formatTime("10:00")} · Daily`,
  );
  expect(lumen.notifications).toHaveLength(1);
});

it("waits for a connection, and keeps a due action listed until it is done", async () => {
  morning();
  const lumen = await startLumen([respond("No change.")]);
  await lumen.actions.add({
    ...flight,
    schedule: { date: "2026-12-23", time: "10:00" },
  });
  lumen.online(false);
  await lumen.advanceTo("2026-12-23T11:00");
  expect(lumen.requests).toEqual([]);
  expect((await lumen.actions.list())[0]?.when).toBe(
    `Due today at ${formatTime("10:00")}`,
  );
  await lumen.online(true);
  await settle();
  expect(prompt(lumen.requests)).toContain("running late");
  expect(await lumen.actions.list()).toEqual([]);
});

it("answers the user before starting the next queued run", async () => {
  morning();
  const lumen = await startLumen([
    respond("First result."),
    "Hello!",
    respond("Second result."),
  ]);
  for (const time of ["10:00", "10:01"])
    await lumen.actions.add({
      ...flight,
      schedule: { date: "2026-12-23", time },
    });
  lumen.online(false);
  await lumen.advanceTo("2026-12-23T10:30");
  const runs = lumen.online(true);
  while (!lumen.requests.length) await Promise.resolve();
  await lumen.ask("Hi");
  await runs;
  expect(lumen.messages()).toEqual([
    "First result.",
    "Hello!",
    "Second result.",
  ]);
  expect(await lumen.actions.list()).toEqual([]);
});

it("shows each turn only the runs that are not still waiting", async () => {
  morning();
  const lumen = await startLumen([
    respond("First result."),
    "Hello!",
    respond("Second result."),
    "Both are done.",
  ]);
  for (const [title, time] of [
    ["First check", "10:00"],
    ["Second check", "10:01"],
  ] as const)
    await lumen.actions.add({
      title,
      instructions: `Do the ${title}`,
      schedule: { date: "2026-12-23", time },
    });
  lumen.online(false);
  await lumen.advanceTo("2026-12-23T10:30");
  const runs = lumen.online(true);
  while (!lumen.requests.length) await Promise.resolve();
  await lumen.ask("Hi");
  await runs;
  await lumen.ask("Did you check both?");
  const mentions = (title: string) =>
    lumen.requests.map((input) => JSON.stringify(input).includes(title));
  expect(mentions("First check")).toEqual([true, true, true, true]);
  expect(mentions("Second check")).toEqual([false, false, true, true]);
});

it("stays quiet when the instructions ask for that", async () => {
  morning();
  const lumen = await startLumen([call("lumen_event_silent")]);
  await lumen.actions.add({
    ...flight,
    schedule: { date: "2026-12-23", time: "10:00", repeat: "weekdays" },
  });
  await lumen.advanceTo("2026-12-23T10:00");
  expect(lumen.messages()).toEqual([]);
  expect(lumen.notifications).toEqual([]);
  expect((await lumen.actions.list())[0]?.when).toBe(
    `Tomorrow at ${formatTime("10:00")} · Weekdays`,
  );
});

it("leaves deletions and its own plans to the user while they are away", async () => {
  morning();
  const lumen = await startLumen([
    call("delete_note"),
    call("lumen_schedule_action", { ...flight, time: "12:00" }),
    respond("I need your OK to delete the old note."),
  ]);
  await lumen.actions.add({
    ...flight,
    schedule: { date: "2026-12-23", time: "10:00" },
  });
  await lumen.advanceTo("2026-12-23T10:00");
  expect(lumen.ran).toEqual([]);
  expect(await lumen.actions.list()).toEqual([]);
  expect(lumen.notifications[0]?.body).toBe(
    "I need your OK to delete the old note.",
  );
});

it("tells the user once when a run fails, and finishes it on a later try", async () => {
  morning();
  const lumen = await startLumen([
    new Error("offline"),
    new Error("still offline"),
    respond("No change."),
  ]);
  await lumen.actions.add({
    ...flight,
    schedule: { date: "2026-12-23", time: "10:00" },
  });
  await lumen.advanceTo("2026-12-23T10:00");
  await lumen.chat.schedulePendingEventTurns();
  expect(lumen.failures).toHaveLength(2);
  expect(lumen.notifications).toEqual([
    {
      title: flight.title,
      body: "Lumen couldn’t finish “Check the flight price”. Check your API key or connection, then try again.",
    },
  ]);
  expect((await lumen.actions.list())[0]?.when).toStartWith("Due ");
  await lumen.chat.schedulePendingEventTurns();
  await settle();
  expect(lumen.messages()).toEqual(["No change."]);
  expect(await lumen.actions.list()).toEqual([]);
});

it("finishes the remaining steps when a run was cut off partway", async () => {
  morning();
  const lumen = await startLumen([
    call("read_price"),
    call("save_note"),
    new Error("offline"),
    call("save_note"),
    respond("Saved both notes."),
  ]);
  await lumen.actions.add({
    ...flight,
    schedule: { date: "2026-12-23", time: "10:00" },
  });
  await lumen.advanceTo("2026-12-23T10:00");
  expect(prompt(lumen.requests)).not.toContain("An earlier attempt stopped");
  await lumen.chat.schedulePendingEventTurns();
  await settle();
  expect(lumen.ran).toEqual(["save_note", "save_note"]);
  expect(JSON.stringify(lumen.requests[3])).toContain(
    "An earlier attempt stopped",
  );
  expect(lumen.messages()).toEqual(["Saved both notes."]);
  expect(await lumen.actions.list()).toEqual([]);
});

it("tries a failed step again when the run is retried", async () => {
  morning();
  const lumen = await startLumen([
    call("read_price"),
    new Error("offline"),
    respond("No change."),
  ]);
  await lumen.actions.add({
    ...flight,
    schedule: { date: "2026-12-23", time: "10:00" },
  });
  await lumen.advanceTo("2026-12-23T10:00");
  setSystemTime(new Date("2026-12-23T10:30"));
  await lumen.chat.schedulePendingEventTurns();
  await settle();
  expect(prompt(lumen.requests)).toContain("do try a failed one again");
  expect(prompt(lumen.requests)).toContain("an earlier attempt was cut off");
  expect(lumen.messages()).toEqual(["No change."]);
});

it("never repeats a run that may already have changed something", async () => {
  morning();
  const lumen = await startLumen([]);
  await lumen.actions.add({
    ...flight,
    schedule: { date: "2026-12-23", time: "10:00", repeat: "daily" },
  });
  lumen.online(false);
  await lumen.advanceTo("2026-12-23T10:00");
  await lumen.storage.update((draft) => {
    const run = draft.conversation.find(isScheduledRun);
    if (!run) throw new Error("Not queued");
    draft.conversation.push({
      kind: "tool-execution",
      id: crypto.randomUUID(),
      call: { id: "1", name: "save_note", arguments: "{}" },
      origin: { type: "event", eventId: run.id },
      startedAt: Date.now(),
      outcome: { status: "started" },
    });
  });
  await lumen.online(true);
  await settle();
  expect(lumen.requests).toEqual([]);
  expect(lumen.failures[0]).toContain("won’t repeat it");
  expect(lumen.notifications).toHaveLength(1);
  // The next day is unaffected.
  expect((await lumen.actions.list())[0]?.when).toBe(
    `Tomorrow at ${formatTime("10:00")} · Daily`,
  );
});

it("keeps scheduled actions, even one that is due, when the chat is cleared", async () => {
  morning();
  const lumen = await startLumen([respond("No change.")]);
  await lumen.actions.add({
    ...flight,
    schedule: { date: "2026-12-23", time: "10:00" },
  });
  lumen.online(false);
  await lumen.advanceTo("2026-12-23T10:00");
  await lumen.chat.clearConversation();
  await settle();
  expect(await lumen.actions.list()).toHaveLength(1);
  await lumen.online(true);
  await settle();
  expect(lumen.messages()).toEqual(["No change."]);
  expect(await lumen.actions.list()).toEqual([]);
});

it("cancels an action, including one that is waiting to run", async () => {
  morning();
  const lumen = await startLumen([
    call("lumen_list_scheduled_actions"),
    "Which one?",
  ]);
  const { id } = await lumen.actions.add({
    ...flight,
    schedule: { date: "2026-12-23", time: "10:00", repeat: "daily" },
  });
  await lumen.ask("What have you got planned?");
  expect(prompt(lumen.requests)).toContain(
    `Today at ${formatTime("10:00")} · Daily`,
  );
  lumen.online(false);
  await lumen.advanceTo("2026-12-23T10:00");
  const before = lumen.changes();
  const cancel = () =>
    lumen.tools.executeTool("lumen_cancel_scheduled_action", { actionId: id });
  expect(await cancel()).toEqual({ success: true });
  expect(lumen.changes()).toBeGreaterThan(before);
  expect(await cancel()).toMatchObject({ success: false });
  await lumen.online(true);
  await lumen.advanceTo("2026-12-25T12:00");
  // Nothing is left for a later reply to mistake for unfinished work.
  expect(lumen.storage.snapshot().conversation.some(isScheduledRun)).toBe(
    false,
  );
  expect(lumen.requests).toHaveLength(2);
});

it("changes only the details it is given", async () => {
  morning();
  const lumen = await startLumen([respond("Checked both.")]);
  const { id } = await lumen.actions.add({
    ...flight,
    schedule: { date: "2026-12-23", time: "10:00", repeat: "daily" },
  });
  const change = (args: Record<string, unknown>) =>
    lumen.tools.executeTool("lumen_change_scheduled_action", {
      actionId: id,
      ...args,
    });
  expect(await change({ time: "11:30" })).toMatchObject({
    success: true,
    data: { ...flight, when: `Today at ${formatTime("11:30")} · Daily` },
  });
  lumen.online(false);
  await lumen.advanceTo("2026-12-23T11:30");
  // New instructions reach the run that is already due.
  expect(await change({ instructions: "Check the hotel too." })).toMatchObject({
    data: { when: `Due today at ${formatTime("11:30")} · Daily` },
  });
  await settle();
  await lumen.online(true);
  await settle();
  expect(prompt(lumen.requests)).toContain("Check the hotel too.");
  expect(prompt(lumen.requests)).not.toContain("£412");
  expect(lumen.messages()).toEqual(["Checked both."]);
});

it("rejects past times and malformed details before saving", async () => {
  morning();
  const { tools, actions } = await startLumen([]);
  const schedule = (args: Record<string, unknown>) =>
    tools.executeTool("lumen_schedule_action", { ...flight, ...args });
  for (const args of [
    { date: "2026-12-22", time: "10:00" },
    { time: "10am" },
    { time: "10:00", repeat: "hourly" },
    { time: "10:00", title: " " },
    { time: "10:00", cost: 1 },
  ])
    expect(await schedule(args)).toMatchObject({
      success: false,
      retryable: true,
    });
  expect(await actions.list()).toEqual([]);
  for (let index = 0; index < 20; index++)
    expect((await schedule({ time: "10:00" })).success).toBe(true);
  expect(await schedule({ time: "10:00" })).toMatchObject({
    success: false,
    error: expect.stringContaining("Cancel one first"),
  });
});

it("records its own scheduling calls like any other tool", async () => {
  morning();
  const { storage, ask } = await startLumen([
    call("lumen_schedule_action", { ...flight, time: "12:00" }),
    "Noon it is.",
  ]);
  await ask("Check at noon");
  expect(
    storage.snapshot().conversation.filter(isToolExecution)[0]?.outcome,
  ).toMatchObject({ status: "completed", result: { success: true } });
});
