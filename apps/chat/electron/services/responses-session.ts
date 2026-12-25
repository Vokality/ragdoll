import { toResponseInputItems } from "openai/lib/responses/ResponseInputItems";
import type { AgentResponse } from "../../shared/conversation.js";
import { z } from "zod";
import type {
  ResponseCreateParamsStreaming,
  ResponseInputItem,
  ResponseOutputItem,
  ResponseStreamEvent,
} from "openai/resources/responses/responses";
import { ProviderFailure } from "./provider-failure.js";
import type {
  AgentModelConfig,
  AgentResponseRequest,
  AgentResponseSession,
  ResponseRound,
  AgentResponseOutput,
} from "./agent-service.js";

const messageSchema = z.object({
  type: z.literal("message"),
  role: z.literal("assistant"),
  content: z.array(
    z.discriminatedUnion("type", [
      z.object({ type: z.literal("output_text"), text: z.string() }),
      z.object({ type: z.literal("refusal"), refusal: z.string() }),
    ]),
  ),
  phase: z.enum(["commentary", "final_answer"]).nullish(),
});
const toolCallSchema = z.object({
  type: z.literal("function_call"),
  call_id: z.string().min(1),
  name: z.string().min(1),
  arguments: z.string(),
});

function readMessage(value: unknown): AgentResponse {
  const message = messageSchema.parse(value);
  return {
    content: message.content
      .map((part) => (part.type === "output_text" ? part.text : part.refusal))
      .join(""),
    ...(message.phase === undefined ? {} : { phase: message.phase }),
  };
}

export interface ResponseTransport {
  stream(
    params: ResponseCreateParamsStreaming,
    signal?: AbortSignal,
  ): Promise<AsyncIterable<ResponseStreamEvent>>;
}

export interface ReplayPolicy {
  preserveMessagePhases: boolean;
  requestEncryptedReasoning: boolean;
}

export class ResponsesSession implements AgentResponseSession {
  private static readonly MAX_INTRA_TURN_CHARS = 500_000;
  private readonly input: ResponseInputItem[] = [];
  private readonly config: AgentModelConfig;
  private readonly transport: ResponseTransport;
  private readonly replay: ReplayPolicy;
  private readonly providerName: string;

  constructor(
    config: AgentModelConfig,
    transport: ResponseTransport,
    replay: ReplayPolicy,
    providerName: string,
  ) {
    this.config = config;
    this.transport = transport;
    this.replay = replay;
    this.providerName = providerName;
  }

  private compactInput(): void {
    let total = 0;
    for (const item of this.input) {
      total += JSON.stringify(item).length;
    }
    if (total <= ResponsesSession.MAX_INTRA_TURN_CHARS) return;
    // Shorten oldest tool outputs in place first so call/output pairing stays intact.
    for (
      let i = 0;
      i < this.input.length && total > ResponsesSession.MAX_INTRA_TURN_CHARS;
      i += 1
    ) {
      const item = this.input[i];
      if (
        item &&
        item.type === "function_call_output" &&
        typeof item.output === "string" &&
        item.output.length > 600
      ) {
        const shortened = `${item.output.slice(0, 500)}… (shortened during turn)`;
        total -= item.output.length - shortened.length;
        this.input[i] = { ...item, output: shortened };
      }
    }
  }

  async respond(request: AgentResponseRequest): Promise<ResponseRound> {
    request.signal?.throwIfAborted();
    this.input.push(
      ...request.input.map((item) => {
        if (
          this.replay.preserveMessagePhases ||
          item.type === "function_call" ||
          item.type === "function_call_output" ||
          !("phase" in item)
        )
          return item;
        const { phase: _phase, ...message } = item;
        return message;
      }),
    );
    this.compactInput();
    const stream = await this.transport.stream(
      {
        model: this.config.model,
        reasoning: { effort: this.config.reasoningEffort },
        instructions: this.config.systemPrompt,
        input: [...this.input],
        tools: request.tools,
        tool_choice: request.toolChoice,
        stream: true,
        store: false,
        // OpenAI returns encrypted reasoning automatically when store is false.
        ...(this.replay.requestEncryptedReasoning
          ? { include: ["reasoning.encrypted_content"] }
          : {}),
        max_output_tokens: this.config.maxOutputTokens,
      },
      request.signal,
    );
    let completed: ResponseOutputItem[] | undefined;
    for await (const event of stream) {
      request.signal?.throwIfAborted();
      if (
        event.type === "response.output_text.delta" ||
        event.type === "response.refusal.delta"
      ) {
        if (typeof event.delta !== "string") {
          throw new Error("Model stream delta must be a string");
        }
        request.events?.onText(event.delta);
      }
      if (
        event.type === "response.output_item.done" &&
        event.item.type === "message" &&
        event.item.status === "completed"
      ) {
        const message = readMessage(event.item);
        if (message.content.trim()) await request.events?.onMessage(message);
      }
      if (event.type === "response.completed")
        completed = event.response.output;
      if (event.type === "response.incomplete")
        throw new ProviderFailure(
          event.response.incomplete_details?.reason === "content_filter"
            ? "blocked"
            : "too-long",
          this.providerName,
        );
      if (event.type === "response.failed")
        throw ProviderFailure.fromCode(
          event.response.error?.code,
          this.providerName,
          event.response.error?.message,
        );
      if (event.type === "error")
        throw ProviderFailure.fromCode(
          event.code,
          this.providerName,
          event.message,
        );
    }
    if (!completed) throw new ProviderFailure("interrupted", this.providerName);
    const output = completed.flatMap((item): AgentResponseOutput[] => {
      if (item.type === "reasoning") return [];
      if (item.type === "function_call") return [toolCallSchema.parse(item)];
      if (item.type === "message")
        return [{ type: "message", role: "assistant", ...readMessage(item) }];
      throw new Error(`Unsupported response output item: ${item.type}`);
    });
    // Replay provider state only after the entire round has been validated.
    this.input.push(...toResponseInputItems(completed));
    return { output };
  }
}
