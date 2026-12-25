import {
  noAttachments,
  noMaterials,
  textDraft,
} from "../test-support/messages.js";
import type { AgentResponse } from "../../shared/conversation.js";
import { configuredAgent } from "../test-support/configured-agent.js";
import type { AgentModelConfig } from "./agent-service.js";
import type { AgentToolResult } from "../domain/tool-outcome.js";
import { createInMemoryStorageRepository } from "../test-support/in-memory-storage-repository.js";
import { ToolActivityService } from "./tool-activity-service.js";
import { WebToolService } from "./web-tool-service.js";
import { ToolHistoryService } from "./tool-history-service.js";
import { ChatApplicationService } from "./chat-application-service.js";
import {
  isToolExecution,
  projectVisibleConversation,
} from "../domain/conversation.js";
import { describe, expect, it } from "bun:test";
import type { ToolDefinition } from "@vokality/ragdoll-extensions";
import type {
  ModelInput,
  ModelToolChoice,
  AgentResponseOutput,
} from "./agent-service.js";
import type { ExtensionConversationEvent } from "../domain/conversation.js";
import {
  ToolCallingAgentRunner,
  type AgentResponseSession,
  type AgentResponseSessionFactory,
  type AgentToolService,
  type PendingToolCall,
  type AgentTurnEvents,
  type ResponseRound,
} from "./agent-service.js";

const config: AgentModelConfig = {
  model: "test-model",
  reasoningEffort: "low",
  maxOutputTokens: 500,
  maxToolRounds: 5,
  systemPrompt: "Test prompt",
};

const trigger: ExtensionConversationEvent = {
  kind: "extension-event",
  id: "event-1",
  extensionId: "tic-tac-toe",
  type: "game.move",
  payload: { currentPlayer: "agent" },
  turnPolicy: "start-turn",
  requiredToolName: "tic_tac_toe_place",
  occurredAt: 1,
};

function toolCall(id: string, name: string, args: Record<string, unknown>) {
  return { id, name, arguments: JSON.stringify(args) };
}

function round(...calls: PendingToolCall[]): ResponseRound {
  return {
    output: calls.map((call) => ({
      type: "function_call",
      call_id: call.id,
      name: call.name,
      arguments: call.arguments,
    })),
  };
}
function responseMessage(
  content: string,
  phase: "commentary" | "final_answer" = "final_answer",
): Extract<AgentResponseOutput, { type: "message" }> {
  return {
    type: "message",
    role: "assistant",
    phase,
    content,
  };
}
function responseRound(content: string): ResponseRound {
  return { output: content ? [responseMessage(content)] : [] };
}
function observe(onText: (text: string) => void = () => {}): AgentTurnEvents {
  return { onText, onMessage: async () => {} };
}
class ScriptedResponseSession implements AgentResponseSession {
  readonly toolChoices: ModelToolChoice[] = [];
  readonly toolNames: string[][] = [];
  readonly messages: ModelInput[][] = [];

  private readonly rounds: (ResponseRound | Error)[];

  constructor(rounds: (ResponseRound | Error)[]) {
    this.rounds = rounds;
  }

  async respond(
    request: Parameters<AgentResponseSession["respond"]>[0],
  ): Promise<ResponseRound> {
    this.toolChoices.push(request.toolChoice);
    this.toolNames.push(
      request.tools.flatMap((tool) =>
        tool.type === "function" ? [tool.name] : [],
      ),
    );
    this.messages.push(structuredClone(request.input));
    const next = this.rounds.shift();
    if (!next) throw new Error("No scripted completion remains");
    if (next instanceof Error) throw next;
    for (const item of next.output) {
      if (item.type !== "message") continue;
      const content = item.content;
      request.events?.onText(content);
      request.signal?.throwIfAborted();
      await request.events?.onMessage({ content, phase: item.phase });
    }
    return next;
  }
}

function createRunner(
  rounds: (ResponseRound | Error)[],
  results: AgentToolResult[],
  storage = createInMemoryStorageRepository(),
): {
  storage: ReturnType<typeof createInMemoryStorageRepository>;
  runner: ToolCallingAgentRunner;
  session: ScriptedResponseSession;
  executed: Array<{ name: string; args: Record<string, unknown> }>;
} {
  const definitions: ToolDefinition[] = [
    {
      type: "function",
      function: {
        name: "tic_tac_toe_place",
        description: "Place a mark",
        parameters: {
          type: "object",
          properties: {},
          additionalProperties: false,
        },
      },
    },
  ];
  const executed: Array<{ name: string; args: Record<string, unknown> }> = [];
  const tools: AgentToolService = {
    getTools: () => definitions,
    getToolsForExtension: (extensionId) =>
      extensionId === "tic-tac-toe" ? definitions : [],
    executeTool: async (name, args) => {
      executed.push({ name, args });
      const result = results.shift();
      if (!result) throw new Error("No scripted tool result remains");
      return result;
    },
  };
  const session = new ScriptedResponseSession(rounds);
  const sessions: AgentResponseSessionFactory = {
    create: () => session,
  };
  return {
    storage,
    runner: new ToolCallingAgentRunner(
      tools,
      config,
      sessions,
      new ToolHistoryService(storage),
      noAttachments,
    ),
    session,
    executed,
  };
}

describe("ToolCallingAgentRunner event tool rounds", () => {
  it("rejects a decision that bypasses the event's required tool", async () => {
    const { runner, session } = createRunner(
      [
        round(
          toolCall("decision-1", "lumen_event_respond", {
            content: "I moved without calling the tool.",
          }),
        ),
      ],
      [],
    );

    await expect(
      runner.runEventTurn("key", [trigger], trigger),
    ).rejects.toThrow(
      "Event turn attempted a decision before required tool 'tic_tac_toe_place' succeeded",
    );
    expect(session.toolChoices).toEqual([
      {
        type: "function",
        name: "tic_tac_toe_place",
      },
    ]);
  });

  it("lets the model shorten an over-long event response instead of failing the turn", async () => {
    const { runner, session } = createRunner(
      [
        round(toolCall("place-1", "tic_tac_toe_place", { row: 1, col: 1 })),
        round(
          toolCall("decision-1", "lumen_event_respond", {
            content: "x".repeat(501),
          }),
        ),
        round(
          toolCall("decision-2", "lumen_event_respond", {
            content: "Your move.",
          }),
        ),
      ],
      [{ success: true }],
    );

    await expect(
      runner.runEventTurn("key", [trigger], trigger),
    ).resolves.toMatchObject({ disposition: "respond", content: "Your move." });
    expect(session.toolChoices.at(-1)).toEqual({
      type: "function",
      name: "lumen_event_respond",
    });
    expect(JSON.stringify(session.messages.at(-1))).toContain(
      "Invalid event decision",
    );
  });

  it("feeds a successful extension result back before accepting a decision", async () => {
    const { runner, session, executed } = createRunner(
      [
        round(
          toolCall("place-1", "tic_tac_toe_place", { row: 1, col: 1 }),
          toolCall("decision-1", "lumen_event_silent", {}),
        ),
        round(toolCall("decision-2", "lumen_event_silent", {})),
      ],
      [{ success: true, data: { moveIndex: 2 } }],
    );

    await expect(
      runner.runEventTurn("key", [trigger], trigger),
    ).resolves.toEqual({
      disposition: "silent",
    });
    expect(executed).toEqual([
      { name: "tic_tac_toe_place", args: { row: 1, col: 1 } },
    ]);
    expect(session.toolChoices).toEqual([
      {
        type: "function",
        name: "tic_tac_toe_place",
      },
      "required",
    ]);
    expect(session.toolNames[1]).toEqual([
      "lumen_event_respond",
      "lumen_event_silent",
    ]);
    expect(session.messages[1]).toContainEqual({
      type: "function_call_output",
      call_id: "place-1",
      output: JSON.stringify({
        args: { row: 1, col: 1 },
        result: { success: true, data: { moveIndex: 2 } },
      }),
    });
  });

  it("forces a retry after an illegal move and preserves its board feedback", async () => {
    const { runner, session, executed } = createRunner(
      [
        round(
          toolCall("place-1", "tic_tac_toe_place", { row: 0, col: 0 }),
          toolCall("decision-1", "lumen_event_silent", {}),
        ),
        round(toolCall("place-2", "tic_tac_toe_place", { row: 1, col: 1 })),
        round(
          toolCall("decision-2", "lumen_event_respond", {
            content: "I moved to the center.",
          }),
        ),
      ],
      [
        {
          success: false,
          retryable: true,
          error: "Move is not in legalMoves",
          data: { currentPlayer: "agent", legalMoves: [{ row: 1, col: 1 }] },
        },
        { success: true, data: { moveIndex: 2 } },
      ],
    );

    await expect(
      runner.runEventTurn("key", [trigger], trigger),
    ).resolves.toEqual({
      disposition: "respond",
      content: "I moved to the center.",
    });
    expect(executed).toEqual([
      { name: "tic_tac_toe_place", args: { row: 0, col: 0 } },
      { name: "tic_tac_toe_place", args: { row: 1, col: 1 } },
    ]);
    expect(session.toolChoices).toEqual([
      {
        type: "function",
        name: "tic_tac_toe_place",
      },
      {
        type: "function",
        name: "tic_tac_toe_place",
      },
      "required",
    ]);
    expect(session.messages[1]).toContainEqual({
      type: "function_call_output",
      call_id: "place-1",
      output: JSON.stringify({
        args: { row: 0, col: 0 },
        result: {
          success: false,
          retryable: true,
          error: "Move is not in legalMoves",
          data: { currentPlayer: "agent", legalMoves: [{ row: 1, col: 1 }] },
        },
      }),
    });
  });

  it("rejects a required tool not owned by the source extension", async () => {
    const { runner } = createRunner([], []);
    const invalidTrigger: ExtensionConversationEvent = {
      ...trigger,
      requiredToolName: "pausePomodoro",
    };

    await expect(
      runner.runEventTurn("key", [invalidTrigger], invalidTrigger),
    ).rejects.toThrow(
      "Extension 'tic-tac-toe' cannot require unowned tool 'pausePomodoro'",
    );
  });
});

describe("ToolCallingAgentRunner user tool rounds", () => {
  it("forces the same tool to retry a retryable failure", async () => {
    const { runner, session, executed } = createRunner(
      [
        round(toolCall("place-1", "tic_tac_toe_place", { row: 0, col: 0 })),
        round(toolCall("place-2", "tic_tac_toe_place", { row: 1, col: 1 })),
        responseRound("I moved to the center."),
      ],
      [
        {
          success: false,
          retryable: true,
          error: "Move is not in legalMoves",
          data: { legalMoves: [{ row: 1, col: 1 }] },
        },
        { success: true, data: { moveIndex: 2 } },
      ],
    );

    await expect(
      runner.runUserTurn("key", [], observe()),
    ).resolves.toBeUndefined();
    expect(executed).toEqual([
      { name: "tic_tac_toe_place", args: { row: 0, col: 0 } },
      { name: "tic_tac_toe_place", args: { row: 1, col: 1 } },
    ]);
    expect(session.toolChoices).toEqual([
      "auto",
      {
        type: "function",
        name: "tic_tac_toe_place",
      },
      "auto",
    ]);
  });
});

describe("user-turn text recovery", () => {
  it("recovers an empty final response without repeating a completed tool", async () => {
    const { runner, session, executed } = createRunner(
      [
        round(toolCall("move", "tic_tac_toe_place", { row: 0, col: 0 })),
        responseRound(""),
        responseRound("Done."),
      ],
      [{ success: true }],
    );
    expect(await runner.runUserTurn("key", [], observe())).toBeUndefined();
    expect(executed).toHaveLength(1);
    expect(session.toolChoices).toEqual(["auto", "auto", "none"]);
    expect(session.toolNames[2]).toEqual([]);
    expect(
      session.messages
        .flat()
        .some((message) => message.type === "function_call_output"),
    ).toBe(true);
  });
  it("stops after one empty recovery response", async () => {
    const { runner, session } = createRunner(
      [responseRound(""), responseRound("")],
      [],
    );
    await expect(runner.runUserTurn("key", [], observe())).rejects.toThrow(
      "didn’t come up with a reply",
    );
    expect(session.toolChoices).toEqual(["auto", "none"]);
  });
});

it("keeps a long chat and a large result within what a request may hold", async () => {
  const { runner, session } = createRunner(
    [
      round(toolCall("read", "tic_tac_toe_place", {})),
      responseRound("Here is what it says."),
    ],
    [{ success: true, data: "r".repeat(300_000) }],
  );
  await runner.runUserTurn(
    "key",
    Array.from({ length: 50 }, (_, index) => ({
      id: `message-${index}`,
      role: "user" as const,
      content: `${index} ${"m".repeat(9_000)}`,
    })),
    observe(),
  );
  const [history, results] = session.messages.map(
    (input) => JSON.stringify(input).length,
  );
  expect(history).toBeWithin(300_000, 410_000);
  expect(results).toBeWithin(200_000, 260_000);
});

describe("user turn continuation", () => {
  it("keeps progress, executes batches and later rounds, and recovers an empty final reply", async () => {
    const { runner, session, executed } = createRunner(
      [
        {
          output: [
            responseMessage("Checking.", "commentary"),
            ...round(
              toolCall("a", "tic_tac_toe_place", { row: 0 }),
              toolCall("b", "tic_tac_toe_place", { row: 1 }),
            ).output,
          ],
        },
        round(toolCall("c", "tic_tac_toe_place", { row: 2 })),
        responseRound(""),
        responseRound("Done."),
      ],
      [{ success: true }, { success: true }, { success: true }],
    );
    let streamed = "";
    expect(
      await runner.runUserTurn(
        "key",
        [],
        observe((text) => {
          streamed += text;
        }),
      ),
    ).toBeUndefined();
    expect(streamed).toBe("Checking.Done.");
    expect(executed).toHaveLength(3);
    expect(
      session.messages[1]
        ?.filter((message) => message.type === "function_call_output")
        .map((message) => message.call_id),
    ).toEqual(["a", "b"]);
    expect(
      session.messages
        .flat()
        .filter((message) => message.type === "function_call_output")
        .map((message) => message.call_id),
    ).toEqual(["a", "b", "c"]);
    expect(session.toolChoices).toEqual(["auto", "auto", "auto", "none"]);
  });

  it("returns malformed argument errors alongside successful calls and retries only the failed call", async () => {
    const { runner, session, executed } = createRunner(
      [
        round(
          { id: "bad", name: "tic_tac_toe_place", arguments: "{" },
          toolCall("good", "tic_tac_toe_place", { row: 1 }),
        ),
        round(toolCall("fixed", "tic_tac_toe_place", { row: 0 })),
        responseRound("Done"),
      ],
      [{ success: true }, { success: true }],
    );
    await runner.runUserTurn("key", [], observe());
    expect(executed.map((call) => call.args)).toEqual([{ row: 1 }, { row: 0 }]);
    expect(
      session.messages[1]?.filter(
        (message) => message.type === "function_call_output",
      ),
    ).toHaveLength(2);
    expect(session.toolChoices[1]).toEqual({
      type: "function",
      name: "tic_tac_toe_place",
    });
  });

  it("feeds unexpected tool failures back without forcing a replay", async () => {
    const { runner, session, executed } = createRunner(
      [
        round(
          toolCall("a", "tic_tac_toe_place", {}),
          toolCall("b", "tic_tac_toe_place", {}),
        ),
        responseRound("The actions could not be confirmed."),
      ],
      [],
    );
    await runner.runUserTurn("key", [], observe());
    expect(executed).toHaveLength(2);
    expect(session.toolChoices).toEqual(["auto", "auto"]);
    const results = session.messages[1]?.filter(
      (message) => message.type === "function_call_output",
    );
    expect(results).toHaveLength(2);
    expect(results?.[0]?.output).toContain('"retryable":false');
  });

  for (const failure of [
    "stream interrupted",
    "content_filter",
    "max_output_tokens",
  ]) {
    it(`rejects an unfinished response: ${failure}`, async () => {
      const { runner } = createRunner([new Error(failure)], []);
      await expect(runner.runUserTurn("key", [], observe())).rejects.toThrow();
    });
  }

  it("does not start tools after cancellation during streaming", async () => {
    const abort = new AbortController();
    const { runner, executed } = createRunner(
      [
        {
          output: [
            responseMessage("Starting", "commentary"),
            ...round(toolCall("a", "tic_tac_toe_place", {})).output,
          ],
        },
      ],
      [{ success: true }],
    );
    await expect(
      runner.runUserTurn(
        "key",
        [],
        observe(() => abort.abort()),
        abort.signal,
      ),
    ).rejects.toThrow();
    expect(executed).toHaveLength(0);
  });
});

it("stops the remaining tool batch when cancelled during an action", async () => {
  const abort = new AbortController();
  const executed: string[] = [];
  const session = new ScriptedResponseSession([
    round(toolCall("a", "first", {}), toolCall("b", "second", {})),
  ]);
  const tools: AgentToolService = {
    getTools: () => [],
    getToolsForExtension: () => [],
    executeTool: async (name) => {
      executed.push(name);
      abort.abort();
      return { success: true };
    },
  };
  const runner = new ToolCallingAgentRunner(
    tools,
    config,
    {
      create: () => session,
    },
    new ToolHistoryService(createInMemoryStorageRepository()),
    noAttachments,
  );
  await expect(
    runner.runUserTurn("key", [], observe(), abort.signal),
  ).rejects.toThrow();
  expect(executed).toEqual(["first"]);
  expect(session.messages).toHaveLength(1);
});

it("clears foreground search on failure without transmitting the query or replaying a fast retry", async () => {
  const visible = Promise.withResolvers<void>();
  const updates: Array<ReturnType<ToolActivityService["snapshot"]>> = [];
  const activity = new ToolActivityService((next) => {
    updates.push(next);
    if (next) visible.resolve();
  });
  let attempts = 0;
  const tools = new WebToolService(
    {
      getTools: () => [],
      getToolsForExtension: () => [],
      executeTool: async () => {
        throw new Error("Unexpected delegate");
      },
    },
    {
      search: async () => {
        if (++attempts === 1) {
          await visible.promise;
          throw new Error("Unavailable");
        }
        return { text: "Done", sources: [] };
      },
    },
  );
  const session = new ScriptedResponseSession([
    round(toolCall("first", "lumen_search_web", { query: "private" })),
    round(toolCall("second", "lumen_search_web", { query: "private" })),
    responseRound("Done"),
  ]);
  const runner = new ToolCallingAgentRunner(
    tools,
    config,
    { create: () => session },
    new ToolHistoryService(createInMemoryStorageRepository()),
    noAttachments,
    activity,
  );
  await runner.runUserTurn("key", [], observe());
  expect(attempts).toBe(2);
  expect(updates).toEqual([
    { label: "Searching the web", icon: "globe" },
    null,
  ]);
  expect(activity.snapshot()).toBeNull();
});

it("a late tool completion cannot clear a newer activity and abort hides it immediately", async () => {
  const shown = Promise.withResolvers<void>();
  const activity = new ToolActivityService((next) => {
    if (next) shown.resolve();
  });
  const abort = new AbortController();
  const old = activity.begin("old", { label: "Old", icon: "star" });
  const drawing = { label: "Drawing", icon: "canvas" } as const;
  const latest = activity.begin("new", drawing, abort.signal);
  await shown.promise;
  old.end();
  expect(activity.snapshot()).toEqual(drawing);
  abort.abort();
  expect(activity.snapshot()).toBeNull();
  latest.end();
});

describe("durable tool history", () => {
  it("retains tool results after a failed reply and feeds them to a later turn after restart", async () => {
    const { runner, storage } = createRunner(
      [
        {
          output: [
            responseMessage("Working.", "commentary"),
            ...round(toolCall("draw-1", "tic_tac_toe_place", { row: 1 }))
              .output,
          ],
        },
        new Error("Stream interrupted"),
      ],
      [{ success: true, data: { elementId: "sun", revision: 2 } }],
    );
    const chat = new ChatApplicationService(
      storage,
      noMaterials,
      configuredAgent(runner),
      () => {},
      () => {},
    );
    const result = await chat.sendMessage(textDraft("Draw"), {
      streamingText() {},
      streamEnded() {},
    });
    expect(result.success).toBe(false);
    const persisted = storage.snapshot();
    const records = persisted.conversation.filter(isToolExecution);
    expect(records).toHaveLength(1);
    expect(records[0]?.outcome).toMatchObject({
      status: "completed",
      result: { success: true, data: { elementId: "sun", revision: 2 } },
    });
    expect(await chat.getConversation()).toEqual([
      { id: expect.any(String), role: "user", content: "Draw" },
      {
        id: expect.any(String),
        role: "assistant",
        content: "Working.",
        phase: "commentary",
        recovery: { kind: "review" },
      },
    ]);
    const restored = createInMemoryStorageRepository(persisted);
    const next = createRunner(
      [responseRound("I added the sun.")],
      [],
      restored,
    );
    await next.runner.runUserTurn(
      "key",
      (await restored.read()).conversation,
      observe(),
    );
    const messages = next.session.messages[0] ?? [];
    const call = messages.find((message) => message.type === "function_call");
    expect(call).toMatchObject({
      type: "function_call",
      name: "tic_tac_toe_place",
      arguments: '{"row":1}',
    });
    expect(
      messages.find((message) => message.type === "function_call_output")
        ?.output,
    ).toContain('"elementId":"sun"');
    expect(next.executed).toHaveLength(0);
    await chat.clearConversation();
    expect(storage.snapshot().conversation).toEqual([]);
  });

  it("records malformed calls as failures without losing successful calls in the batch", async () => {
    const { runner, storage } = createRunner(
      [
        round(
          { id: "bad", name: "tic_tac_toe_place", arguments: "{" },
          toolCall("good", "tic_tac_toe_place", { row: 0 }),
        ),
        responseRound("One failed"),
      ],
      [{ success: true }],
    );
    await runner.runUserTurn("key", [], observe());
    const records = storage.snapshot().conversation.filter(isToolExecution);
    expect(
      records.map(
        (record) =>
          record.outcome.status === "completed" &&
          record.outcome.result.success,
      ),
    ).toEqual([false, true]);
    expect(records[0]?.call.arguments).toBe("{");
  });

  it("shows an unknown outcome for an interrupted execution without inventing success", async () => {
    const storage = createInMemoryStorageRepository();
    await new ToolHistoryService(storage).start(
      toolCall("old", "tic_tac_toe_place", { row: 0 }),
      { type: "user" },
    );
    const { runner, session, executed } = createRunner(
      [responseRound("I need to check the board.")],
      [],
      storage,
    );
    await runner.runUserTurn("key", storage.snapshot().conversation, observe());
    const result = session.messages[0]?.find(
      (message) => message.type === "function_call_output",
    );
    expect(result?.output).toContain('"status":"unknown"');
    expect(executed).toHaveLength(0);
    expect(projectVisibleConversation(storage.snapshot().conversation)).toEqual(
      [],
    );
  });

  it("does not repeat a completed required event action when its decision is retried", async () => {
    const first = createRunner(
      [round(toolCall("move", "tic_tac_toe_place", { row: 1 }))],
      [{ success: true }],
    );
    await expect(
      first.runner.runEventTurn("key", [trigger], trigger),
    ).rejects.toThrow("No scripted completion");
    const history = first.storage.snapshot().conversation;
    const next = createRunner(
      [round(toolCall("decision", "lumen_event_silent", {}))],
      [],
      first.storage,
    );
    expect(
      await next.runner.runEventTurn("key", [trigger, ...history], trigger),
    ).toEqual({ disposition: "silent" });
    expect(next.executed).toHaveLength(0);
    expect(next.session.toolChoices).toEqual(["required"]);
    expect(next.session.toolNames[0]).toEqual([
      "lumen_event_respond",
      "lumen_event_silent",
    ]);
  });

  it("does not retry an event action whose previous outcome is unknown", async () => {
    const storage = createInMemoryStorageRepository();
    await new ToolHistoryService(storage).start(
      toolCall("old", "tic_tac_toe_place", {}),
      { type: "event", eventId: trigger.id },
    );
    const { runner, executed } = createRunner([], [], storage);
    await expect(
      runner.runEventTurn(
        "key",
        [trigger, ...storage.snapshot().conversation],
        trigger,
      ),
    ).rejects.toThrow("unknown outcome");
    expect(executed).toHaveLength(0);
  });
});

it("does not run a tool when its started record cannot be persisted", async () => {
  const storage = createInMemoryStorageRepository();
  storage.update = async () => {
    throw new Error("History storage unavailable");
  };
  const { runner, executed } = createRunner(
    [round(toolCall("a", "tic_tac_toe_place", {}))],
    [{ success: true }],
    storage,
  );
  await expect(runner.runUserTurn("key", [], observe())).rejects.toThrow(
    "History storage unavailable",
  );
  expect(executed).toHaveLength(0);
});

it("stops the batch and leaves an unknown outcome if result persistence fails", async () => {
  const storage = createInMemoryStorageRepository();
  const update = storage.update;
  let writes = 0;
  storage.update = async (mutator) => {
    writes++;
    if (writes === 2) throw new Error("Result storage failed");
    return update(mutator);
  };
  const { runner, executed } = createRunner(
    [
      round(
        toolCall("a", "tic_tac_toe_place", {}),
        toolCall("b", "tic_tac_toe_place", {}),
      ),
    ],
    [{ success: true }, { success: true }],
    storage,
  );
  await expect(runner.runUserTurn("key", [], observe())).rejects.toThrow(
    "Result storage failed",
  );
  expect(executed).toHaveLength(1);
  const records = storage.snapshot().conversation.filter(isToolExecution);
  expect(records).toHaveLength(1);
  expect(records[0]?.outcome).toEqual({ status: "started" });
});

it("streams and saves source citations even when the final model reply omits them", async () => {
  const sources = [{ title: "NASA", url: "https://www.nasa.gov/" }];
  const { runner, storage } = createRunner(
    [
      round(toolCall("search", "lumen_search_web", { query: "news" })),
      responseRound("NASA announced a mission."),
    ],
    [{ success: true, data: { answer: "A mission" }, sources }],
  );
  let streamed = "";
  const messages: AgentResponse[] = [];
  await runner.runUserTurn("key", [], {
    onText: (text) => {
      streamed += text;
    },
    onMessage: async (message) => {
      messages.push(message);
    },
  });
  expect(messages).toEqual([
    { content: "NASA announced a mission.", sources, phase: "final_answer" },
  ]);
  expect(streamed).toBe(messages.map((message) => message.content).join(""));
  expect(
    storage.snapshot().conversation.filter(isToolExecution)[0]?.outcome,
  ).toMatchObject({ status: "completed", result: { sources } });
});

it("cites what it found before stopping for a question", async () => {
  const sources = [{ title: "Guide", url: "https://example.com/guide" }];
  const storage = createInMemoryStorageRepository();
  const tools: AgentToolService = {
    getTools: () => [],
    getToolsForExtension: () => [],
    executeTool: async (name, _args, options) => {
      if (name === "search") return { success: true, data: "Found", sources };
      if (options?.exchanges) return { success: true };
      return {
        status: "input-required",
        success: false,
        request: {
          kind: "approval",
          message: "Apply it?",
          details: [],
          canRemember: false,
        },
      };
    },
  };
  const session = new ScriptedResponseSession([
    round(toolCall("one", "search", {})),
    round(toolCall("two", "apply", {})),
    responseRound("Applied, as the guide says."),
  ]);
  const chat = new ChatApplicationService(
    storage,
    noMaterials,
    configuredAgent(
      new ToolCallingAgentRunner(
        tools,
        config,
        { create: () => session },
        new ToolHistoryService(storage),
        noAttachments,
      ),
    ),
    () => {},
    (error) => {
      throw error;
    },
  );
  const events = { streamingText: () => {}, streamEnded: () => {} };
  await chat.sendMessage(textDraft("Follow the guide"), events);
  const waiting = storage.snapshot().conversation.at(-1);
  if (!waiting || !isToolExecution(waiting)) throw new Error("Not waiting");
  await chat.answerQuestion(
    { executionId: waiting.id, index: 0 },
    { action: "approve", remember: false },
    events,
  );
  expect(storage.snapshot().conversation.at(-1)).toMatchObject({
    content: "Applied, as the guide says.",
    sources,
  });
});

it("persists commentary before tools and passes each tool result to the session", async () => {
  const progress = responseMessage("I'll check the board.", "commentary");
  const { runner, session, executed } = createRunner(
    [
      {
        output: [
          progress,
          ...round(toolCall("call_1", "tic_tac_toe_place", { row: 0 })).output,
        ],
      },
      responseRound("Done."),
    ],
    [{ success: true }],
  );
  const messages: AgentResponse[] = [];
  await runner.runUserTurn("key", [], {
    onText: () => {},
    onMessage: async (message) => {
      if (message.phase === "commentary") expect(executed).toEqual([]);
      messages.push(message);
    },
  });
  expect(messages).toEqual([
    { content: "I'll check the board.", phase: "commentary" },
    { content: "Done.", phase: "final_answer" },
  ]);
  expect(session.messages[1]).toContainEqual({
    type: "function_call_output",
    call_id: "call_1",
    output: JSON.stringify({ args: { row: 0 }, result: { success: true } }),
  });
});

it("continues a commentary-only response instead of mistaking it for the final answer", async () => {
  const { runner, session } = createRunner(
    [
      { output: [responseMessage("I'll look into that.", "commentary")] },
      responseRound("Here is the answer."),
    ],
    [],
  );
  const messages: AgentResponse[] = [];
  await runner.runUserTurn(
    "key",
    [
      {
        id: "message-802",
        role: "assistant",
        content: "Old update",
        phase: "commentary",
      },
      {
        id: "message-803",
        role: "assistant",
        content: "Old answer",
        phase: "final_answer",
      },
    ],
    {
      onText: () => {},
      onMessage: async (message) => {
        messages.push(message);
      },
    },
  );
  expect(messages).toHaveLength(2);
  expect(session.messages).toHaveLength(2);
  expect(session.messages[0]?.slice(0, 2)).toEqual([
    { role: "assistant", content: "Old update", phase: "commentary" },
    { role: "assistant", content: "Old answer", phase: "final_answer" },
  ]);
});

it("never invents an acknowledgment when the model goes directly to a tool", async () => {
  const { runner, executed } = createRunner(
    [
      round(toolCall("call_1", "tic_tac_toe_place", { row: 0 })),
      responseRound("Done."),
    ],
    [{ success: true }],
  );
  const messages: AgentResponse[] = [];
  await runner.runUserTurn("key", [], {
    onText: () => {},
    onMessage: async (message) => {
      expect(executed).toHaveLength(1);
      messages.push(message);
    },
  });
  expect(messages).toEqual([{ content: "Done.", phase: "final_answer" }]);
});

it("does not invent a phase for legacy history or drop an explicit null phase", async () => {
  const { runner, session } = createRunner([responseRound("Hello")], []);
  await runner.runUserTurn(
    "key",
    [
      { id: "message-844", role: "assistant", content: "Legacy" },
      {
        id: "message-845",
        role: "assistant",
        content: "Unclassified",
        phase: null,
      },
    ],
    observe(),
  );
  expect(session.messages[0]).toEqual([
    { role: "assistant", content: "Legacy" },
    { role: "assistant", content: "Unclassified", phase: null },
  ]);
});

it("blocks a second optional action after losing an event reply", async () => {
  const event = { ...trigger, requiredToolName: undefined };
  const storage = createInMemoryStorageRepository();
  const history = new ToolHistoryService(storage);
  const call = toolCall("first", "tic_tac_toe_place", { row: 0 });
  const id = await history.start(call, { type: "event", eventId: event.id });
  await history.complete(id, { success: true });
  const next = createRunner([round(call)], [], storage);
  await expect(
    next.runner.runEventTurn("key", storage.snapshot().conversation, event),
  ).rejects.toThrow("already completed");
  expect(next.executed).toHaveLength(0);
  expect(next.session.toolNames[0]).toEqual([
    "lumen_event_respond",
    "lumen_event_silent",
  ]);
});
