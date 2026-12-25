import { noMaterials, textDraft } from "../test-support/messages.js";
import {
  isChatMessage,
  type ConversationItem,
} from "../../shared/conversation.js";
import { configuredAgent } from "../test-support/configured-agent.js";
import { describe, expect, it } from "bun:test";
import type {
  ConversationEntry,
  EventTurnOutcome,
  ExtensionConversationEvent,
} from "../domain/conversation.js";
import { createInMemoryStorageRepository } from "../test-support/in-memory-storage-repository.js";
import type { AgentRunner, AgentTurnEvents } from "./agent-service.js";
import { ChatApplicationService } from "./chat-application-service.js";
import { ConversationEventService } from "./conversation-event-service.js";

const eventDependencies = {
  createId: () => globalThis.crypto.randomUUID(),
  now: Date.now,
};
const ignoreError = () => undefined;

class StubAgentRunner implements AgentRunner {
  eventOutcome: EventTurnOutcome = { disposition: "silent" };
  eventError: Error | null = null;
  eventConversations: ReadonlyArray<readonly ConversationEntry[]> = [];
  userConversations: ReadonlyArray<readonly ConversationEntry[]> = [];

  async runUserTurn(
    _apiKey: string,
    conversation: readonly ConversationEntry[],
    events: AgentTurnEvents,
  ): Promise<void> {
    this.userConversations = [...this.userConversations, conversation];
    events.onText("Hello");
    events.onText(" there");
    await events.onMessage({ content: "Hello there" });
  }

  async runEventTurn(
    _apiKey: string,
    conversation: readonly ConversationEntry[],
    _trigger: ExtensionConversationEvent,
  ): Promise<EventTurnOutcome> {
    this.eventConversations = [...this.eventConversations, conversation];
    if (this.eventError) throw this.eventError;
    return this.eventOutcome;
  }
}

function createChat(agent = new StubAgentRunner()) {
  const storage = createInMemoryStorageRepository();
  const projections: ConversationItem[][] = [];
  const chat = new ChatApplicationService(
    storage,
    noMaterials,
    configuredAgent(agent),
    (conversation) => projections.push(conversation),
    ignoreError,
  );
  return { agent, chat, projections, storage };
}

describe("ChatApplicationService", () => {
  it("shutdown saves partial text and queued messages, and takes no more", async () => {
    let markStarted = () => {};
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const agent: AgentRunner = {
      runUserTurn: async (_key, _conversation, stream, signal) => {
        stream.onText("Partial answer");
        markStarted();
        await new Promise<void>((_resolve, reject) => {
          signal?.addEventListener(
            "abort",
            () => reject(new Error("Aborted")),
            { once: true },
          );
        });
        return;
      },
      runEventTurn: async () => ({ disposition: "silent" }),
    };
    const storage = createInMemoryStorageRepository();
    const chat = new ChatApplicationService(
      storage,
      noMaterials,
      configuredAgent(agent),
      () => {},
      ignoreError,
    );
    const callbacks = { streamingText() {}, streamEnded() {} };
    const first = chat.sendMessage(textDraft("First"), callbacks);
    await started;
    const second = chat.sendMessage(textDraft("Queued"), callbacks);
    await chat.destroy();
    expect(await first).toEqual({ success: true });
    expect(await second).toMatchObject({ success: false, saved: true });
    expect(await chat.sendMessage(textDraft("Late"), callbacks)).toMatchObject({
      success: false,
    });
    expect(await chat.clearConversation()).toMatchObject({ success: false });
    expect(storage.snapshot().conversation).toEqual([
      { id: expect.any(String), role: "user", content: "First" },
      { id: expect.any(String), role: "assistant", content: "Partial answer" },
      {
        id: expect.any(String),
        role: "user",
        content: "Queued",
        recovery: { kind: "retry", request: expect.any(Object) },
      },
    ]);
  });

  it("answers a message sent during startup once Lumen is ready", async () => {
    const { agent, chat, storage } = createChat();
    const ready = Promise.withResolvers<void>();
    chat.holdUntil(ready.promise);
    const callbacks = { streamingText() {}, streamEnded() {} };
    const sent = chat.sendMessage(textDraft("Early"), callbacks);
    await Bun.sleep(5);
    expect(agent.userConversations).toEqual([]);
    ready.resolve();
    expect(await sent).toEqual({ success: true });
    expect(storage.snapshot().conversation).toMatchObject([
      { role: "user", content: "Early" },
      { role: "assistant", content: "Hello there" },
    ]);
  });

  it("stops a message that is waiting, and lets the work ahead of it finish", async () => {
    const started = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    let eventStopped: boolean | undefined;
    let asked = 0;
    const storage = createInMemoryStorageRepository();
    const chat = new ChatApplicationService(
      storage,
      noMaterials,
      configuredAgent({
        runUserTurn: async (_key, _history, events) => {
          asked++;
          await events.onMessage({ content: "Hello" });
        },
        runEventTurn: async (_key, _history, _event, signal) => {
          started.resolve();
          await gate.promise;
          eventStopped = signal?.aborted;
          return { disposition: "respond", content: "Checked." };
        },
      }),
      () => {},
      ignoreError,
    );
    await new ConversationEventService(storage, eventDependencies).publish(
      "pomodoro",
      { type: "timer.completed", payload: {}, turnPolicy: "start-turn" },
    );
    const background = chat.schedulePendingEventTurns();
    await started.promise;
    const callbacks = { streamingText() {}, streamEnded() {} };
    const waiting = chat.sendMessage(textDraft("Never mind"), callbacks);
    chat.cancelActiveTurn();
    expect(await waiting).toEqual({
      success: false,
      error: "Stopped before the message was sent.",
    });

    gate.resolve();
    await background;
    expect(eventStopped).toBe(false);
    expect(asked).toBe(0);
    expect(await chat.sendMessage(textDraft("Hi"), callbacks)).toEqual({
      success: true,
    });
    expect(await chat.getConversation()).toMatchObject([
      { role: "assistant", content: "Checked." },
      { role: "user", content: "Hi" },
      { role: "assistant", content: "Hello" },
    ]);
  });

  it("keeps a message sent during startup when Lumen quits before it is ready", async () => {
    const { agent, chat, storage } = createChat();
    chat.holdUntil(new Promise(() => {}));
    const sent = chat.sendMessage(textDraft("Early"), {
      streamingText() {},
      streamEnded() {},
    });
    await chat.destroy();
    expect(await sent).toMatchObject({ success: false, saved: true });
    expect(agent.userConversations).toEqual([]);
    expect(storage.snapshot().conversation).toMatchObject([
      { role: "user", content: "Early", recovery: { kind: "retry" } },
    ]);
  });

  it("shutdown completes an active event and retains unstarted events for next launch", async () => {
    let markStarted = () => {};
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    let finishEvent = () => {};
    const eventGate = new Promise<void>((resolve) => {
      finishEvent = resolve;
    });
    let calls = 0;
    const agent: AgentRunner = {
      runUserTurn: async (_key, _history, events) => {
        await events.onMessage({ content: "Hello" });
      },
      runEventTurn: async () => {
        calls += 1;
        markStarted();
        await eventGate;
        return { disposition: "respond", content: "Finished" };
      },
    };
    const storage = createInMemoryStorageRepository();
    const chat = new ChatApplicationService(
      storage,
      noMaterials,
      configuredAgent(agent),
      () => {},
      ignoreError,
    );
    const events = new ConversationEventService(storage, eventDependencies);
    await events.publish("timer", {
      type: "timer.first",
      payload: {},
      turnPolicy: "start-turn",
    });
    const second = await events.publish("timer", {
      type: "timer.second",
      payload: {},
      turnPolicy: "start-turn",
    });
    const run = chat.schedulePendingEventTurns();
    await started;
    let stopped = false;
    const stopping = chat.destroy().then(() => {
      stopped = true;
    });
    await Promise.resolve();
    expect(stopped).toBe(false);
    finishEvent();
    await Promise.all([run, stopping]);
    await chat.schedulePendingEventTurns();
    expect(calls).toBe(1);
    expect(storage.snapshot().pendingAgentTurns).toMatchObject([
      { triggerEventId: second.eventId },
    ]);
    expect(storage.snapshot().conversation.at(-1)).toEqual({
      id: expect.any(String),
      role: "assistant",
      content: "Finished",
    });
  });

  it("owns user-message persistence and publishes the visible projection", async () => {
    const { chat, projections, storage } = createChat();
    const streamed: string[] = [];
    let streamEnded = 0;

    expect(
      await chat.sendMessage(textDraft(" Hi "), {
        streamingText: (text) => streamed.push(text),
        streamEnded: () => {
          streamEnded += 1;
        },
      }),
    ).toEqual({ success: true });

    expect(streamed).toEqual(["Hello", " there"]);
    expect(streamEnded).toBe(1);
    expect(storage.snapshot().conversation).toEqual([
      { id: expect.any(String), role: "user", content: "Hi" },
      { id: expect.any(String), role: "assistant", content: "Hello there" },
    ]);
    expect(projections.at(-1)).toEqual([
      { id: expect.any(String), role: "user", content: "Hi" },
      { id: expect.any(String), role: "assistant", content: "Hello there" },
    ]);
  });

  it("completes an event turn silently while retaining its conversation entry", async () => {
    const { agent, chat, storage } = createChat();
    const events = new ConversationEventService(storage, eventDependencies);
    await events.publish("pomodoro", {
      type: "timer.completed",
      payload: { completedPhase: "focus" },
      turnPolicy: "start-turn",
    });

    await chat.schedulePendingEventTurns();

    expect(agent.eventConversations[0]?.[0]).toMatchObject({
      kind: "extension-event",
      extensionId: "pomodoro",
      type: "timer.completed",
    });
    expect(storage.snapshot().conversation).toHaveLength(1);
    expect(storage.snapshot().pendingAgentTurns).toEqual([]);
  });

  it("includes record-only events in the next user turn", async () => {
    const { agent, chat, storage } = createChat();
    const events = new ConversationEventService(storage, eventDependencies);
    await events.publish("calendar", {
      type: "calendar.synchronized",
      payload: { changed: 3 },
      turnPolicy: "record-only",
    });

    await chat.sendMessage(textDraft("What changed?"), {
      streamingText: () => {},
      streamEnded: () => {},
    });

    expect(agent.userConversations[0]).toMatchObject([
      {
        kind: "extension-event",
        extensionId: "calendar",
        type: "calendar.synchronized",
      },
      { id: expect.any(String), role: "user", content: "What changed?" },
    ]);
    expect(storage.snapshot().pendingAgentTurns).toEqual([]);
  });

  it("persists and publishes an event-triggered assistant response", async () => {
    const agent = new StubAgentRunner();
    agent.eventOutcome = {
      disposition: "respond",
      content: "Your focus session is complete.",
    };
    const { chat, projections, storage } = createChat(agent);
    const events = new ConversationEventService(storage, eventDependencies);
    await events.publish("pomodoro", {
      type: "timer.completed",
      payload: { completedPhase: "focus" },
      turnPolicy: "start-turn",
    });

    await chat.schedulePendingEventTurns();

    expect(storage.snapshot().conversation?.at(-1)).toEqual({
      id: expect.any(String),
      role: "assistant",
      content: "Your focus session is complete.",
    });
    expect(projections.at(-1)).toEqual([
      {
        id: expect.any(String),
        role: "assistant",
        content: "Your focus session is complete.",
      },
    ]);
    expect(storage.snapshot().pendingAgentTurns).toEqual([]);
  });

  it("retains a pending event job when agent evaluation fails", async () => {
    const reportedErrors: unknown[] = [];
    const agent = new StubAgentRunner();
    agent.eventError = new Error("model unavailable");
    const storage = createInMemoryStorageRepository();
    const chat = new ChatApplicationService(
      storage,
      noMaterials,
      configuredAgent(agent),
      () => {},
      (error) => reportedErrors.push(error),
    );
    const events = new ConversationEventService(storage, eventDependencies);
    const published = await events.publish("pomodoro", {
      type: "timer.completed",
      payload: { completedPhase: "focus" },
      turnPolicy: "start-turn",
    });

    await chat.schedulePendingEventTurns();

    expect(storage.snapshot().pendingAgentTurns).toEqual([
      {
        triggerEventId: published.eventId,
        createdAt: expect.any(Number),
      },
    ]);
    expect(reportedErrors).toEqual([agent.eventError]);
  });

  it("runs later event jobs when an earlier one keeps failing", async () => {
    const reportedErrors: unknown[] = [];
    const evaluated: string[] = [];
    const agent: AgentRunner = {
      runUserTurn: async () => {},
      runEventTurn: async (_key, _history, trigger) => {
        evaluated.push(trigger.type);
        if (trigger.type === "game.move") throw new Error("unowned tool");
        return { disposition: "respond", content: "Time is up" };
      },
    };
    const storage = createInMemoryStorageRepository();
    const chat = new ChatApplicationService(
      storage,
      noMaterials,
      configuredAgent(agent),
      () => {},
      (error) => reportedErrors.push(error),
    );
    const events = new ConversationEventService(storage, eventDependencies);
    const blocked = await events.publish("game", {
      type: "game.move",
      payload: {},
      turnPolicy: "start-turn",
    });
    await events.publish("pomodoro", {
      type: "timer.completed",
      payload: {},
      turnPolicy: "start-turn",
    });

    await chat.schedulePendingEventTurns();

    expect(evaluated).toEqual(["game.move", "timer.completed"]);
    expect(reportedErrors).toHaveLength(1);
    expect(storage.snapshot().pendingAgentTurns).toMatchObject([
      { triggerEventId: blocked.eventId },
    ]);
    expect(storage.snapshot().conversation.at(-1)).toMatchObject({
      role: "assistant",
      content: "Time is up",
    });
  });

  it("drops a pending job whose trigger event no longer exists", async () => {
    const reportedErrors: unknown[] = [];
    const storage = createInMemoryStorageRepository();
    const chat = new ChatApplicationService(
      storage,
      noMaterials,
      configuredAgent(new StubAgentRunner()),
      () => {},
      (error) => reportedErrors.push(error),
    );
    await storage.update((draft) => {
      draft.pendingAgentTurns.push({ triggerEventId: "gone", createdAt: 1 });
    });

    await chat.schedulePendingEventTurns();

    expect(storage.snapshot().pendingAgentTurns).toEqual([]);
    expect(reportedErrors).toHaveLength(1);
  });

  it("leaves an event interrupted by shutdown pending and unintroduced", async () => {
    let markStarted = () => {};
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    // Mirrors PersonalAgent, which reports an aborted event turn as silent.
    const agent: AgentRunner = {
      runUserTurn: async () => {},
      runEventTurn: (_key, _history, _trigger, signal) =>
        new Promise((resolve) => {
          markStarted();
          signal?.addEventListener("abort", () =>
            resolve({ disposition: "silent" }),
          );
        }),
    };
    const storage = createInMemoryStorageRepository();
    const chat = new ChatApplicationService(
      storage,
      noMaterials,
      configuredAgent(agent),
      () => {},
      ignoreError,
    );
    await storage.update((draft) => {
      draft.conversation.push({
        kind: "app-event",
        id: "onboarding",
        type: "app.onboarding",
        payload: {},
        turnPolicy: "start-turn",
        occurredAt: 1,
      });
      draft.pendingAgentTurns.push({
        triggerEventId: "onboarding",
        createdAt: 1,
      });
    });

    const run = chat.schedulePendingEventTurns();
    await started;
    await Promise.all([chat.destroy(), run]);

    expect(storage.snapshot().pendingAgentTurns).toEqual([
      { triggerEventId: "onboarding", createdAt: 1 },
    ]);
    expect(storage.snapshot().experience.introduced).toBe(false);
  });

  it("keeps partial streamed text when the user cancels mid-turn", async () => {
    let releaseTurn: () => void = () => {};
    const turnGate = new Promise<void>((resolve) => {
      releaseTurn = resolve;
    });
    const agent: AgentRunner = {
      runUserTurn: async (_apiKey, _conversation, events, signal) => {
        events.onText("Partial ");
        events.onText("answer");
        await turnGate;
        if (signal?.aborted) throw new Error("Request was aborted.");
        return;
      },
      runEventTurn: async () => ({ disposition: "silent" }),
    };
    const storage = createInMemoryStorageRepository();
    const projections: ConversationItem[][] = [];
    const chat = new ChatApplicationService(
      storage,
      noMaterials,
      configuredAgent(agent),
      (conversation) => projections.push(conversation),
      ignoreError,
    );

    let streamEnded = 0;
    const turn = chat.sendMessage(textDraft("Hi"), {
      streamingText: () => {},
      streamEnded: () => {
        streamEnded += 1;
      },
    });
    await Bun.sleep(0);
    chat.cancelActiveTurn();
    releaseTurn();

    expect(await turn).toEqual({ success: true });
    expect(streamEnded).toBe(1);
    expect(storage.snapshot().conversation).toEqual([
      { id: expect.any(String), role: "user", content: "Hi" },
      { id: expect.any(String), role: "assistant", content: "Partial answer" },
    ]);
    expect(projections.at(-1)).toEqual([
      { id: expect.any(String), role: "user", content: "Hi" },
      { id: expect.any(String), role: "assistant", content: "Partial answer" },
    ]);
  });

  it("ends the stream when the reply cannot be saved", async () => {
    const storage = createInMemoryStorageRepository();
    let canSave = true;
    const chat = new ChatApplicationService(
      {
        ...storage,
        update: (recipe) =>
          canSave
            ? storage.update(recipe)
            : Promise.reject(new Error("disk full")),
      },
      noMaterials,
      configuredAgent({
        runUserTurn: async (_key, _entries, { onText, onMessage }) => {
          onText("Hello");
          canSave = false;
          await onMessage({ content: "Hello" });
        },
        runEventTurn: async () => ({ disposition: "silent" }),
      }),
      () => {},
      ignoreError,
    );
    let streamEnded = 0;
    expect(
      await chat.sendMessage(textDraft("Hi"), {
        streamingText: () => {},
        streamEnded: () => {
          streamEnded += 1;
        },
      }),
    ).toMatchObject({ success: false, error: "disk full" });
    expect(streamEnded).toBe(1);
  });

  it("cancels cleanly when nothing has streamed yet", async () => {
    let releaseTurn: () => void = () => {};
    const turnGate = new Promise<void>((resolve) => {
      releaseTurn = resolve;
    });
    const agent: AgentRunner = {
      runUserTurn: async () => {
        await turnGate;
        throw new Error("Request was aborted.");
      },
      runEventTurn: async () => ({ disposition: "silent" }),
    };
    const storage = createInMemoryStorageRepository();
    const chat = new ChatApplicationService(
      storage,
      noMaterials,
      configuredAgent(agent),
      () => {},
      ignoreError,
    );

    let streamEnded = 0;
    const turn = chat.sendMessage(textDraft("Hi"), {
      streamingText: () => {},
      streamEnded: () => {
        streamEnded += 1;
      },
    });
    await Bun.sleep(0);
    chat.cancelActiveTurn();
    releaseTurn();

    expect(await turn).toEqual({ success: true });
    expect(streamEnded).toBe(1);
    expect(storage.snapshot().conversation).toEqual([
      { id: expect.any(String), role: "user", content: "Hi" },
    ]);
  });

  it("serializes event turns behind an active user turn", async () => {
    let releaseUserTurn: () => void = () => {};
    let markUserTurnStarted: () => void = () => {};
    const userTurnStarted = new Promise<void>((resolve) => {
      markUserTurnStarted = resolve;
    });
    const userTurnGate = new Promise<void>((resolve) => {
      releaseUserTurn = resolve;
    });
    const executionOrder: string[] = [];
    const agent: AgentRunner = {
      runUserTurn: async (_key, _history, events) => {
        executionOrder.push("user-started");
        markUserTurnStarted();
        await userTurnGate;
        executionOrder.push("user-finished");
        await events.onMessage({ content: "Done" });
      },
      runEventTurn: async () => {
        executionOrder.push("event-started");
        return { disposition: "silent" };
      },
    };
    const storage = createInMemoryStorageRepository();
    const chat = new ChatApplicationService(
      storage,
      noMaterials,
      configuredAgent(agent),
      () => {},
      ignoreError,
    );
    const events = new ConversationEventService(storage, eventDependencies);

    const userTurn = chat.sendMessage(textDraft("Start"), {
      streamingText: () => {},
      streamEnded: () => {},
    });
    await userTurnStarted;
    await events.publish("pomodoro", {
      type: "timer.completed",
      payload: {},
      turnPolicy: "start-turn",
    });
    const eventTurn = chat.schedulePendingEventTurns();

    expect(executionOrder).toEqual(["user-started"]);
    releaseUserTurn();
    await Promise.all([userTurn, eventTurn]);
    expect(executionOrder).toEqual([
      "user-started",
      "user-finished",
      "event-started",
    ]);
  });
});

it("preserves streamed progress on failure and accepts the next user turn", async () => {
  let calls = 0;
  const agent: AgentRunner = {
    runUserTurn: async (_key, _conversation, stream) => {
      calls += 1;
      stream.onText(calls === 1 ? "Checking." : "Recovered.");
      if (calls === 1) throw new Error("Connection interrupted");
      await stream.onMessage({ content: "Recovered." });
    },
    runEventTurn: async () => ({ disposition: "silent" }),
  };
  const storage = createInMemoryStorageRepository();
  const chat = new ChatApplicationService(
    storage,
    noMaterials,
    configuredAgent(agent),
    () => {},
    ignoreError,
  );
  let ended = 0;
  const events = {
    streamingText: () => {},
    streamEnded: () => {
      ended += 1;
    },
  };
  expect(await chat.sendMessage(textDraft("Check"), events)).toEqual({
    success: false,
    error: "Connection interrupted",
    saved: true,
  });
  expect(storage.snapshot().conversation).toContainEqual({
    id: expect.any(String),
    role: "assistant",
    content: "Checking.",
    incomplete: true,
    recovery: expect.objectContaining({ kind: "retry" }),
  });
  expect(await chat.sendMessage(textDraft("Continue"), events)).toEqual({
    success: true,
  });
  expect(storage.snapshot().conversation).toContainEqual({
    id: expect.any(String),
    role: "assistant",
    content: "Recovered.",
  });
  expect(ended).toBe(2);
});

it("persists and publishes structured citations with user and event responses", async () => {
  const sources = [{ title: "NASA", url: "https://www.nasa.gov/" }];
  const storage = createInMemoryStorageRepository();
  const published: ConversationItem[][] = [];
  const chat = new ChatApplicationService(
    storage,
    noMaterials,
    configuredAgent({
      runUserTurn: async (_key, _history, stream) => {
        stream.onText("News.");
        await stream.onMessage({ content: "News.", sources });
      },
      runEventTurn: async () => ({
        disposition: "respond",
        content: "Update.",
        sources,
      }),
    }),
    (conversation) => published.push(conversation),
    ignoreError,
  );
  await chat.sendMessage(textDraft("Search"), {
    streamingText: () => {},
    streamEnded: () => {},
  });
  const expected: ConversationEntry = {
    id: expect.any(String),
    role: "assistant",
    content: "News.",
    sources,
  };
  expect((await chat.getConversation()).at(-1)).toEqual(expected);
  expect(published.at(-1)?.at(-1)).toEqual(expected);
  const event: ExtensionConversationEvent = {
    kind: "extension-event",
    id: "citation-event",
    extensionId: "test",
    type: "test.update",
    payload: {},
    turnPolicy: "start-turn",
    occurredAt: 1,
  };
  await storage.update((draft) => {
    draft.conversation.push(event);
    draft.pendingAgentTurns.push({ triggerEventId: event.id, createdAt: 1 });
  });
  await chat.schedulePendingEventTurns();
  expect((await chat.getConversation()).at(-1)).toEqual({
    id: expect.any(String),
    role: "assistant",
    content: "Update.",
    sources,
  });
});

it("publishes an acknowledgment before slow work, then a separate final answer without ending early", async () => {
  const gate = Promise.withResolvers<void>();
  const acknowledged = Promise.withResolvers<void>();
  const storage = createInMemoryStorageRepository();
  const order: string[] = [];
  const chat = new ChatApplicationService(
    storage,
    noMaterials,
    configuredAgent({
      runUserTurn: async (_key, _history, events) => {
        events.onText("I'll check.");
        await events.onMessage({ content: "I'll check.", phase: "commentary" });
        acknowledged.resolve();
        await gate.promise;
        events.onText("Found it.");
        await events.onMessage({ content: "Found it.", phase: "final_answer" });
      },
      runEventTurn: async () => ({ disposition: "silent" }),
    }),
    (conversation) =>
      order.push(conversation.filter(isChatMessage).at(-1)?.content ?? ""),
    ignoreError,
  );
  const turn = chat.sendMessage(textDraft("Check"), {
    streamingText: () => {},
    streamEnded: () => order.push("ended"),
  });
  await acknowledged.promise;
  expect(order).toEqual(["Check", "I'll check."]);
  expect((await chat.getConversation()).at(-1)).toEqual({
    id: expect.any(String),
    role: "assistant",
    content: "I'll check.",
    phase: "commentary",
  });
  gate.resolve();
  expect(await turn).toEqual({ success: true });
  expect(order).toEqual(["Check", "I'll check.", "Found it.", "ended"]);
  expect(
    (await chat.getConversation()).filter(
      (item) => isChatMessage(item) && item.role === "assistant",
    ),
  ).toHaveLength(2);
});

it("cancels after commentary without duplicating it or manufacturing a final answer", async () => {
  const ready = Promise.withResolvers<void>();
  const storage = createInMemoryStorageRepository();
  const chat = new ChatApplicationService(
    storage,
    noMaterials,
    configuredAgent({
      runUserTurn: async (_key, _history, events, signal) => {
        events.onText("I'll check.");
        await events.onMessage({ content: "I'll check.", phase: "commentary" });
        const cancelled = new Promise<void>((_resolve, reject) =>
          signal?.addEventListener(
            "abort",
            () => reject(new Error("Cancelled")),
            { once: true },
          ),
        );
        ready.resolve();
        await cancelled;
      },
      runEventTurn: async () => ({ disposition: "silent" }),
    }),
    () => {},
    ignoreError,
  );
  let ends = 0;
  const turn = chat.sendMessage(textDraft("Check"), {
    streamingText: () => {},
    streamEnded: () => {
      ends++;
    },
  });
  await ready.promise;
  chat.cancelActiveTurn();
  expect(await turn).toEqual({ success: true });
  expect(await chat.getConversation()).toEqual([
    { id: expect.any(String), role: "user", content: "Check" },
    {
      id: expect.any(String),
      role: "assistant",
      content: "I'll check.",
      phase: "commentary",
    },
  ]);
  expect(ends).toBe(1);
});

it("processes a job published while the last empty queue snapshot is in flight", async () => {
  const storage = createInMemoryStorageRepository();
  const reading = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const agent = new StubAgentRunner();
  const chat = new ChatApplicationService(
    {
      ...storage,
      async read() {
        const snapshot = await storage.read();
        reading.resolve();
        await release.promise;
        return snapshot;
      },
    },
    noMaterials,
    configuredAgent(agent),
    () => {},
    ignoreError,
  );
  const events = new ConversationEventService(storage, eventDependencies);
  const initial = chat.schedulePendingEventTurns();
  await reading.promise;
  await events.publish("timer", {
    type: "timer.completed",
    payload: {},
    turnPolicy: "start-turn",
  });
  const scheduled = chat.schedulePendingEventTurns();
  release.resolve();
  await Promise.all([initial, scheduled]);
  expect(storage.snapshot().pendingAgentTurns).toEqual([]);
  expect(agent.eventConversations).toHaveLength(1);
});

it("bounds renderer history and projects legacy citations without changing agent history", async () => {
  const { chat, agent, storage, projections } = createChat();
  const legacy = "Saved news.\nSource: [NASA](https://www.nasa.gov/)";
  await storage.update((draft) => {
    for (let i = 0; i < 100; i++)
      draft.conversation.push({
        id: String(i),
        role: "user",
        content: "Older",
      });
    draft.conversation.push({ id: "last", role: "assistant", content: legacy });
  });
  const restored = await chat.getConversation();
  expect(restored).toHaveLength(100);
  expect(restored[0]?.id).toBe("1");
  expect(restored.at(-1)).toEqual({
    id: "last",
    role: "assistant",
    content: "Saved news.",
    sources: [{ title: "NASA", url: "https://www.nasa.gov/" }],
  });
  await chat.sendMessage(textDraft("Next"), {
    streamingText: () => {},
    streamEnded: () => {},
  });
  expect(agent.userConversations[0]).toHaveLength(102);
  expect(agent.userConversations[0]?.[100]).toMatchObject({ content: legacy });
  expect(projections.at(-1)).toHaveLength(100);
  expect(projections.at(-1)?.at(-3)).toEqual(restored.at(-1));
});

it("claims one retry after restart and keeps the question and partial answer without replaying them", async () => {
  const storage = createInMemoryStorageRepository();
  const callbacks = { streamingText() {}, streamEnded() {} };
  const interrupted = new ChatApplicationService(
    storage,
    noMaterials,
    configuredAgent({
      runUserTurn: async (_key, _entries, events) => {
        events.onText("Part");
        throw new Error("Dropped");
      },
      runEventTurn: async () => ({ disposition: "silent" }),
    }),
    () => {},
    ignoreError,
  );
  await interrupted.sendMessage(textDraft("Tell me more"), callbacks);
  const restored = createInMemoryStorageRepository(storage.snapshot());
  const agent = new StubAgentRunner();
  const chat = new ChatApplicationService(
    restored,
    noMaterials,
    configuredAgent(agent),
    () => {},
    ignoreError,
  );
  const before = (await chat.getConversation()).filter(isChatMessage);
  const recovery = before.at(-1)?.recovery;
  if (recovery?.kind !== "retry") throw new Error("Missing retry");
  expect(recovery.request.messageId).toBe(before[0]?.id ?? "");
  const first = chat.sendMessage(recovery.request, callbacks);
  const second = chat.sendMessage(recovery.request, callbacks);
  expect(await first).toEqual({ success: true });
  expect((await second).success).toBe(false);
  expect(agent.userConversations).toEqual([
    restored.snapshot().conversation.slice(0, 1),
  ]);
  const after = (await chat.getConversation()).filter(isChatMessage);
  expect(after.map((m) => m.content)).toEqual([
    "Tell me more",
    "Part",
    "Hello there",
  ]);
  expect(after[1]?.incomplete).toBe(true);
  expect(after.some((m) => m.recovery)).toBe(false);
});

it("keeps only the current timer phase while offline and does not repeat an uncertain action", async () => {
  const storage = createInMemoryStorageRepository();
  let ready = false;
  const events = new ConversationEventService(storage, eventDependencies);
  const processed: string[] = [];
  const chat = new ChatApplicationService(
    storage,
    noMaterials,
    configuredAgent({
      runUserTurn: async () => {},
      runEventTurn: async (_key, _entries, trigger) => {
        processed.push(trigger.id);
        return { disposition: "silent" };
      },
    }),
    () => {},
    ignoreError,
    () => ready,
  );
  const phase = {
    type: "timer.completed",
    turnPolicy: "start-turn",
    replacesPending: true,
    payload: {},
  } as const;
  const other = await events.publish("other", phase);
  await events.publish("pomodoro", phase);
  await chat.schedulePendingEventTurns();
  const last = await events.publish("pomodoro", phase);
  expect(processed).toEqual([]);
  const pending = await events.publish("calendar", {
    type: "calendar.submit",
    turnPolicy: "start-turn",
    payload: {},
  });
  await storage.update((draft) => {
    draft.conversation.push({
      kind: "tool-execution",
      id: "execution",
      startedAt: 0,
      origin: { type: "event", eventId: pending.eventId },
      call: { id: "call", name: "create_event", arguments: "{}" },
      outcome: { status: "started" },
    });
  });
  ready = true;
  await chat.schedulePendingEventTurns();
  await chat.schedulePendingEventTurns();
  expect(processed).toEqual([other.eventId, last.eventId]);
  expect(storage.snapshot().pendingAgentTurns).toEqual([]);
});

it("clearConversation aborts an active turn before clearing and persistently failing events back off and cap", async () => {
  const storage = createInMemoryStorageRepository();
  const events = new ConversationEventService(storage, eventDependencies);
  let aborted = false;
  const started = Promise.withResolvers<void>();
  let eventAttempts = 0;
  const droppedFlags: boolean[] = [];

  const chat = new ChatApplicationService(
    storage,
    noMaterials,
    configuredAgent({
      runUserTurn: async (_key, _entries, _callbacks, signal) => {
        started.resolve();
        await new Promise<void>((resolve, reject) => {
          signal?.addEventListener("abort", () => {
            aborted = true;
            reject(new Error("aborted"));
          });
          setTimeout(resolve, 10_000);
        });
      },
      runEventTurn: async () => {
        eventAttempts += 1;
        throw new Error("persistent failure");
      },
    }),
    () => {},
    (_error, info) => {
      if (info?.dropped !== undefined) droppedFlags.push(info.dropped);
    },
  );

  const sending = chat.sendMessage(
    { id: "u1", content: "hello", attachmentIds: [], references: [] },
    { streamingText: () => {}, streamEnded: () => {} },
  );
  await started.promise;
  expect(await chat.clearConversation()).toEqual({ success: true });
  await sending;
  expect(aborted).toBe(true);
  expect(storage.snapshot().conversation).toEqual([]);

  await events.publish("pomodoro", {
    type: "timer.completed",
    turnPolicy: "start-turn",
    payload: {},
  });
  // First 3 attempts happen immediately (no wall-clock cooldown until 3rd failure).
  await chat.schedulePendingEventTurns();
  await chat.schedulePendingEventTurns();
  await chat.schedulePendingEventTurns();
  expect(eventAttempts).toBe(3);
  expect(droppedFlags).toEqual([false, false, false]);

  // 4th immediate call is held back by exponential backoff (no extra attempt).
  await chat.schedulePendingEventTurns();
  expect(eventAttempts).toBe(3);
  expect(storage.snapshot().pendingAgentTurns).toHaveLength(1);
});
