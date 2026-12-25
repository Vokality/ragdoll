import type {
  AgentToolInputRequired,
  AgentToolResult,
} from "../domain/tool-outcome.js";
import {
  conversationViewSchema,
  isToolExecution,
  replaceEntry,
  persistedToolResultSchema,
  toolExecutionSchema,
  type ConversationEntry,
  type ConversationView,
  type ToolCall,
  type ToolExecution,
  type ToolExecutionOrigin,
} from "../domain/conversation.js";
import type { StorageRepository } from "../infrastructure/storage-repository.js";
import { z } from "zod";

// Same fields as the strict storage schema, but unknown keys are stripped.
const lenientToolResultSchema = z.object(persistedToolResultSchema.shape);

export interface AgentToolHistory {
  start(call: ToolCall, origin: ToolExecutionOrigin): Promise<string>;
  /** Saves the result, and its view if there is one, as one change. */
  complete(
    executionId: string,
    result: AgentToolResult,
  ): Promise<readonly ConversationEntry[]>;
  /** Leaves the call waiting for the user. */
  requestInput(
    executionId: string,
    outcome: AgentToolInputRequired,
  ): Promise<readonly ConversationEntry[]>;
}

function startedExecution(
  conversation: readonly ConversationEntry[],
  executionId: string,
): ToolExecution {
  const entry = conversation.find(
    (candidate): candidate is ToolExecution =>
      isToolExecution(candidate) && candidate.id === executionId,
  );
  if (!entry) throw new Error(`Missing tool execution: ${executionId}`);
  if (entry.outcome.status !== "started")
    throw new Error(`Tool execution already completed: ${executionId}`);
  return entry;
}

/** Durable execution history shared by user turns and extension-event turns. */
export class ToolHistoryService implements AgentToolHistory {
  private readonly storage: StorageRepository;

  constructor(storage: StorageRepository) {
    this.storage = storage;
  }

  async start(call: ToolCall, origin: ToolExecutionOrigin): Promise<string> {
    const entry = toolExecutionSchema.parse({
      kind: "tool-execution",
      id: globalThis.crypto.randomUUID(),
      call,
      origin,
      startedAt: Date.now(),
      outcome: { status: "started" },
    });
    await this.storage.update((draft) => {
      draft.conversation.push(entry);
    });
    return entry.id;
  }

  async requestInput(
    executionId: string,
    { request, state }: AgentToolInputRequired,
  ): Promise<readonly ConversationEntry[]> {
    const { conversation } = await this.storage.update((draft) => {
      const entry = startedExecution(draft.conversation, executionId);
      replaceEntry(draft.conversation, entry, {
        ...entry,
        outcome: {
          status: "input-required",
          request,
          ...(state === undefined ? {} : { state }),
        },
      });
    });
    return conversation;
  }

  async complete(
    executionId: string,
    result: AgentToolResult,
  ): Promise<readonly ConversationEntry[]> {
    // Use the same JSON boundary as the model transport, then validate it.
    // eslint-disable-next-line react-doctor/no-json-parse-stringify-clone -- Serialization intentionally applies toJSON and omits non-JSON fields before persistence.
    const serialized: unknown = JSON.parse(JSON.stringify(result));
    // The tool already ran, so a handler's stray keys must not fail the turn
    // or a view Lumen cannot save and strand this record as started. Keep only
    // what can be persisted.
    const parsed = lenientToolResultSchema.safeParse(serialized);
    const persisted = parsed.success
      ? parsed.data
      : {
          success: false,
          error: "The tool returned a result Lumen could not record.",
          retryable: false,
        };
    const view: ConversationView | undefined =
      result.view &&
      conversationViewSchema.safeParse({
        kind: "view",
        id: globalThis.crypto.randomUUID(),
        executionId,
        createdAt: Date.now(),
        ...result.view,
      }).data;
    const { conversation } = await this.storage.update((draft) => {
      const entry = startedExecution(draft.conversation, executionId);
      replaceEntry(draft.conversation, entry, {
        ...entry,
        outcome: {
          status: "completed",
          completedAt: Date.now(),
          result: persisted,
        },
      });
      if (view) draft.conversation.push(view);
    });
    return conversation;
  }
}
