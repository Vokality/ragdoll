import { noAttachments } from "../test-support/messages.js";
import { expect, it } from "bun:test";
import { z } from "zod";
import {
  createRegistry,
  serializeSlotState,
} from "@vokality/ragdoll-extensions";
import { createExtension as createCanvasExtension } from "@vokality/ragdoll-extension-canvas";
import { createModelProviders } from "./provider-catalog.js";
import { createResponsesProvider } from "./responses-provider.js";
import {
  ToolCallingAgentRunner,
  type AgentModelConfig,
} from "./agent-service.js";
import { ToolHistoryService } from "./tool-history-service.js";
import { createInMemoryStorageRepository } from "../test-support/in-memory-storage-repository.js";

for (const id of ["openai", "grok"] as const) {
  it(`${id}: sends drawable canvas variants and preserves returned shapes through execution and slot serialization`, async () => {
    const registry = createRegistry({
      now: Date.now,
      onListenerError: (error) => {
        throw error;
      },
    });
    await registry.register(createCanvasExtension(), {
      host: {
        capabilities: new Set(["storage", "logger"]),
        storage: {
          read: async () => undefined,
          write: async () => {},
          delete: async () => {},
          list: async () => [],
        },
        logger: { debug() {}, info() {}, warn() {}, error() {} },
      },
    });
    const circle = {
      type: "ellipse",
      id: "circle",
      fill: "#ff0000",
      stroke: "none",
      strokeWidth: 0,
      opacity: 1,
      cx: 200,
      cy: 200,
      rx: 80,
      ry: 80,
    };
    const args = { expectedRevision: 0, elements: [circle], removeIds: [] };
    const storage = createInMemoryStorageRepository();
    let rounds = 0;
    const provider = createModelProviders(async (_url, init) => {
      if (typeof init?.body !== "string")
        throw new Error("Expected JSON request");
      const body = z
        .object({
          tools: z.array(
            z.object({
              name: z.string(),
              parameters: z.record(z.string(), z.unknown()),
            }),
          ),
        })
        .parse(JSON.parse(init.body));
      const draw = body.tools.find((tool) => tool.name === "canvas_draw");
      const schema = z
        .object({
          properties: z.object({
            elements: z.object({
              items: z.object({
                type: z.never().optional(),
                anyOf: z.array(
                  z.object({
                    type: z.literal("object"),
                    properties: z.object({
                      type: z.object({ enum: z.array(z.string()) }),
                    }),
                  }),
                ),
              }),
            }),
          }),
        })
        .parse(draw?.parameters);
      expect(
        schema.properties.elements.items.anyOf.map(
          (branch) => branch.properties.type.enum,
        ),
      ).toEqual([["rect"], ["ellipse"], ["path"], ["text"]]);
      rounds += 1;
      const output =
        rounds === 1
          ? [
              {
                type: "function_call",
                call_id: "draw_circle",
                name: "canvas_draw",
                arguments: JSON.stringify(args),
              },
            ]
          : [
              {
                type: "message",
                id: "drawn",
                role: "assistant",
                status: "completed",
                content: [
                  {
                    type: "output_text",
                    text: "Drew a circle.",
                    annotations: [],
                  },
                ],
              },
            ];
      return new Response(
        `event: response.completed\ndata: ${JSON.stringify({
          type: "response.completed",
          response: { output },
        })}\n\n`,
        { headers: { "content-type": "text/event-stream" } },
      );
    }).get(id);
    if (!provider) throw new Error("Provider missing");
    try {
      const runner = new ToolCallingAgentRunner(
        {
          getTools: () => registry.getAllTools(),
          getToolsForExtension: (extensionId) =>
            registry.getToolsByExtension(extensionId),
          executeTool: async (name, input) => {
            const { success, data, error } = await registry.executeTool(
              name,
              input,
            );
            return { success, data, error };
          },
        },
        {
          model: provider.info.model,
          reasoningEffort: "low",
          maxOutputTokens: 2048,
          maxToolRounds: 2,
          systemPrompt: "Draw the requested shape.",
        },
        provider.sessions,
        new ToolHistoryService(storage),
        noAttachments,
      );
      await runner.runUserTurn(
        "test-key",
        [{ id: "request", role: "user", content: "Draw a circle." }],
        {
          onText() {},
          onMessage: async () => {},
        },
      );
      expect(rounds).toBe(2);
      expect((await storage.read()).conversation).toMatchObject([
        {
          call: { name: "canvas_draw", arguments: JSON.stringify(args) },
          outcome: {
            status: "completed",
            result: {
              success: true,
              data: {
                revision: 1,
                elementCount: 1,
                changedIds: ["circle"],
              },
            },
          },
        },
      ]);
      const slot = registry.getSlot("canvas.main");
      if (!slot) throw new Error("Missing canvas slot");
      expect(
        structuredClone(serializeSlotState(slot.slot.state.getState())),
      ).toMatchObject({
        panel: { type: "canvas", document: { elements: [circle] } },
      });
    } finally {
      await registry.destroy();
    }
  });
  it(`${id}: uses its endpoint and key for validation, tool streaming, replay and cited search`, async () => {
    const baseURL =
      id === "openai" ? "https://api.openai.com/v1" : "https://api.x.ai/v1";
    const requests: Array<Record<string, unknown>> = [];
    const urls: string[] = [];
    let rounds = 0;
    const reasoning = {
      type: "reasoning",
      id: "rs_1",
      summary: [],
      encrypted_content: `${id}-private`,
    };
    const call = {
      type: "function_call",
      call_id: "call_1",
      name: "do_work",
      arguments: '{"value":"ok"}',
    };
    const message = {
      type: "message",
      id: "msg_1",
      role: "assistant",
      status: "completed",
      content: [{ type: "output_text", text: "Done.", annotations: [] }],
    };
    const provider = createModelProviders(async (url, init) => {
      urls.push(String(url));
      expect(new Headers(init?.headers).get("authorization")).toBe(
        `Bearer ${id}-secret`,
      );
      if (String(url).endsWith("/models"))
        return Response.json({ object: "list", data: [] });
      if (typeof init?.body !== "string")
        throw new Error("Expected JSON request");
      const body = z
        .record(z.string(), z.unknown())
        .parse(JSON.parse(init.body));
      requests.push(body);
      if (body.stream) {
        rounds += 1;
        const output =
          rounds === 1 || rounds === 3
            ? [reasoning, { ...call, parsed_arguments: { value: "ok" } }]
            : rounds === 4
              ? [
                  {
                    type: "function_call",
                    call_id: "decision",
                    name: "lumen_event_silent",
                    arguments: "{}",
                  },
                ]
              : [message];
        const events: Array<Record<string, unknown>> =
          rounds === 1
            ? []
            : [
                { type: "response.output_text.delta", delta: "Done." },
                { type: "response.output_item.done", item: message },
              ];
        events.push({ type: "response.completed", response: { output } });
        return new Response(
          events
            .map(
              (event) =>
                `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`,
            )
            .join(""),
          {
            headers: { "content-type": "text/event-stream" },
          },
        );
      }
      return Response.json({
        status: "completed",
        output: [
          { type: "web_search_call", status: "completed", id: "search_1" },
          {
            ...message,
            content: [
              {
                type: "output_text",
                text: "A sourced answer.",
                annotations: [
                  {
                    type: "url_citation",
                    url: "https://example.com/report",
                    title: id === "grok" ? "1" : "Report",
                  },
                ],
              },
            ],
          },
        ],
      });
    }).get(id);
    if (!provider) throw new Error("Provider missing");
    const config: AgentModelConfig = {
      model: provider.info.model,
      reasoningEffort: "low",
      maxOutputTokens: 2048,
      maxToolRounds: 8,
      systemPrompt: "Lumen",
    };
    await provider.validateKey(`${id}-secret`);
    const executed: unknown[] = [];
    const texts: string[] = [];
    const messages: string[] = [];
    const runner = new ToolCallingAgentRunner(
      {
        getTools: () => [
          {
            type: "function",
            function: {
              name: "do_work",
              description: "Work",
              parameters: { type: "object", properties: {} },
            },
          },
        ],
        getToolsForExtension: () => [
          {
            type: "function",
            function: {
              name: "do_work",
              description: "Work",
              parameters: { type: "object", properties: {} },
            },
          },
        ],
        executeTool: async (_name, args) => {
          executed.push(args);
          return { success: true };
        },
      },
      config,
      provider.sessions,
      new ToolHistoryService(createInMemoryStorageRepository()),
      noAttachments,
    );
    await runner.runUserTurn(
      `${id}-secret`,
      [
        {
          id: "message-167",
          role: "assistant",
          content: "Earlier progress",
          phase: "commentary",
        },
        { id: "message-168", role: "user", content: "Work" },
      ],
      {
        onText: (text) => texts.push(text),
        onMessage: async (message) => {
          messages.push(message.content);
        },
      },
    );
    expect(executed).toEqual([{ value: "ok" }]);
    expect(texts).toEqual(["Done."]);
    expect(messages).toEqual(["Done."]);
    expect(requests[0]?.input).toEqual([
      {
        role: "assistant",
        content: "Earlier progress",
        ...(id === "openai" ? { phase: "commentary" } : {}),
      },
      { role: "user", content: "Work" },
    ]);
    expect(requests[1]?.input).toEqual([
      ...z.array(z.unknown()).parse(requests[0]?.input),
      reasoning,
      call,
      {
        type: "function_call_output",
        call_id: "call_1",
        output: JSON.stringify({
          args: { value: "ok" },
          result: { success: true },
        }),
      },
    ]);
    expect(
      await provider.createWebSearch(`${id}-secret`, config).search("news"),
    ).toEqual({
      text: "A sourced answer.",
      sources: [
        {
          url: "https://example.com/report",
          title: id === "grok" ? "example.com" : "Report",
        },
      ],
    });
    expect(
      await runner.runEventTurn(`${id}-secret`, [], {
        kind: "extension-event",
        id: "event_1",
        extensionId: "test",
        type: "test.ready",
        occurredAt: 1,
        payload: {},
        turnPolicy: "start-turn",
        requiredToolName: "do_work",
      }),
    ).toEqual({ disposition: "silent" });
    expect(requests[3]?.tool_choice).toEqual({
      type: "function",
      name: "do_work",
    });
    expect(requests[4]?.tool_choice).toBe("required");
    expect(executed).toEqual([{ value: "ok" }, { value: "ok" }]);
    expect(urls).toEqual([
      `${baseURL}/models`,
      `${baseURL}/responses`,
      `${baseURL}/responses`,
      `${baseURL}/responses`,
      `${baseURL}/responses`,
      `${baseURL}/responses`,
    ]);
    expect(requests.map((request) => request.model)).toEqual([
      config.model,
      config.model,
      config.model,
      config.model,
      config.model,
    ]);
    expect(requests[2]?.tools).toEqual([{ type: "web_search" }]);
    for (const request of requests) {
      expect(request).toMatchObject({
        store: false,
        reasoning: { effort: "low" },
      });
      if (id === "grok" && request.stream) {
        expect(request.include).toEqual(["reasoning.encrypted_content"]);
      } else {
        expect(request).not.toHaveProperty("include");
      }
    }
  });
}

for (const event of [
  { type: "response.output_text.delta", delta: 42 },
  {
    type: "response.completed",
    response: {
      output: [
        { type: "function_call", call_id: "bad", name: "work", arguments: {} },
      ],
    },
  },
]) {
  it(`rejects malformed provider data at ${event.type} before passing it to the agent`, async () => {
    const provider = createModelProviders(
      async () =>
        new Response(
          `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`,
          { headers: { "content-type": "text/event-stream" } },
        ),
    ).get("grok");
    if (!provider) throw new Error("Missing Grok");
    const texts: string[] = [];
    const session = provider.sessions.create("fake", {
      model: provider.info.model,
      reasoningEffort: "low",
      maxOutputTokens: 100,
      maxToolRounds: 1,
      systemPrompt: "Test",
    });
    await expect(
      session.respond({
        input: [],
        tools: [],
        toolChoice: "auto",
        events: {
          onText: (text) => texts.push(text),
          onMessage: async () => {},
        },
      }),
    ).rejects.toThrow();
    expect(texts).toEqual([]);
  });
}

const definition: Parameters<typeof createResponsesProvider>[0] = {
  id: "openai",
  name: "OpenAI",
  model: "test",
  apiKeyUrl: "https://example.com",
  keyPlaceholder: "sk-...",
  baseURL: "https://example.com/v1",
  replay: { preserveMessagePhases: true, requestEncryptedReasoning: false },
};

it("gives a request with large attachments more time to upload", async () => {
  const seconds: number[] = [];
  const provider = createResponsesProvider(definition, async (_url, init) => {
    seconds.push(Number(new Headers(init?.headers).get("x-stainless-timeout")));
    return new Response(null, { status: 400 });
  });
  for (const content of ["Hi", "a".repeat(6_400_000)])
    await expect(
      provider.sessions
        .create("key", {
          model: "test",
          reasoningEffort: "low",
          maxOutputTokens: 100,
          maxToolRounds: 1,
          systemPrompt: "Test",
        })
        .respond({
          input: [{ role: "user", content }],
          tools: [],
          toolChoice: "none",
          events: { onText() {}, onMessage: async () => {} },
        }),
    ).rejects.toThrow("OpenAI");
  expect(seconds).toEqual([45, 145]);
});

it("ends a reply that goes quiet and says the connection dropped", async () => {
  const provider = createResponsesProvider(
    definition,
    async (_url, init) =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(
              new TextEncoder().encode(
                'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"Hel"}\n\n',
              ),
            );
            init?.signal?.addEventListener("abort", () =>
              controller.error(new DOMException("Aborted", "AbortError")),
            );
          },
        }),
        { headers: { "Content-Type": "text/event-stream" } },
      ),
    20,
  );
  let text = "";
  await expect(
    provider.sessions
      .create("key", {
        model: "test",
        reasoningEffort: "low",
        maxOutputTokens: 100,
        maxToolRounds: 1,
        systemPrompt: "Test",
      })
      .respond({
        input: [{ role: "user", content: "Hi" }],
        tools: [],
        toolChoice: "none",
        events: {
          onText: (delta) => {
            text += delta;
          },
          onMessage: async () => {},
        },
      }),
  ).rejects.toMatchObject({ reason: "interrupted" });
  expect(text).toBe("Hel");
});

it("checks a key once and says the provider is unavailable instead of retrying", async () => {
  let requests = 0;
  const provider = createModelProviders(async () => {
    requests++;
    return new Response(null, { status: 503 });
  }).get("openai");
  if (!provider) throw new Error("Missing provider");
  await expect(provider.validateKey("key")).rejects.toThrow("OpenAI");
  expect(requests).toBe(1);
});
