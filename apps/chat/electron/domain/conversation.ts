import { citedResponse } from "./source-citation.js";
import {
  chatMessageSchema,
  sourceCitationSchema,
  VISIBLE_MESSAGE_LIMIT,
  type ConversationItem,
} from "../../shared/conversation.js";
import { messageReferenceSchema } from "../../shared/message-materials.js";
import {
  inputRequestSchema,
  inputResponseSchema,
  type ConversationInputItem,
} from "../../shared/tool-input.js";
import {
  CONVERSATION_EVENT_TYPE_PATTERN,
  presetIconSchema,
  REQUIRED_TOOL_NAME_PATTERN,
} from "@vokality/ragdoll-extensions";
import { z } from "zod";

// Assign IDs once when loading history written before message identities existed.
export const conversationMessageSchema = chatMessageSchema.extend({
  id: chatMessageSchema.shape.id.default(() => globalThis.crypto.randomUUID()),
  /** Items keep the text the user sent, even if they change later. */
  references: z
    .array(messageReferenceSchema.extend({ text: z.string() }))
    .optional(),
});

export const conversationEventInputSchema = z.strictObject({
  type: z.string().min(1).max(100).regex(CONVERSATION_EVENT_TYPE_PATTERN),
  payload: z.record(z.string(), z.json()),
  turnPolicy: z.enum(["record-only", "start-turn"]),
  requiredToolName: z
    .string()
    .min(1)
    .max(100)
    .regex(REQUIRED_TOOL_NAME_PATTERN)
    .optional(),
  deduplicationKey: z.string().min(1).max(200).optional(),
  replacesPending: z.boolean().optional(),
});

export const extensionConversationEventSchema = z.strictObject({
  kind: z.literal("extension-event"),
  id: z.string().min(1),
  extensionId: z.string().min(1),
  type: conversationEventInputSchema.shape.type,
  payload: conversationEventInputSchema.shape.payload,
  turnPolicy: conversationEventInputSchema.shape.turnPolicy,
  requiredToolName: conversationEventInputSchema.shape.requiredToolName,
  deduplicationKey: conversationEventInputSchema.shape.deduplicationKey,
  occurredAt: z.number().int().nonnegative(),
});

export const appConversationEventSchema = extensionConversationEventSchema
  .omit({ extensionId: true, requiredToolName: true })
  .extend({
    kind: z.literal("app-event"),
    type: z.enum(["app.onboarding", "app.focused"]),
  });
export type AppConversationEvent = z.infer<typeof appConversationEventSchema>;
export type AgentConversationEvent =
  ExtensionConversationEvent | AppConversationEvent;
export function isAgentConversationEvent(
  entry: ConversationEntry,
): entry is AgentConversationEvent {
  return (
    "kind" in entry &&
    (entry.kind === "extension-event" || entry.kind === "app-event")
  );
}

export const toolCallSchema = z.strictObject({
  id: z.string().min(1),
  name: z.string().min(1),
  arguments: z.string(),
});

export const persistedToolResultSchema = z.strictObject({
  success: z.boolean(),
  sources: z.array(sourceCitationSchema).optional(),
  data: z.json().optional(),
  error: z.string().optional(),
  retryable: z.boolean().optional(),
});

export const toolExecutionOriginSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("user") }),
  z.strictObject({ type: z.literal("event"), eventId: z.string().min(1) }),
]);

/** One answered question from a tool call. */
export const inputExchangeSchema = z.strictObject({
  request: inputRequestSchema,
  response: inputResponseSchema,
  state: z.json().optional(),
});
export type InputExchange = z.infer<typeof inputExchangeSchema>;

export const toolExecutionSchema = z.strictObject({
  kind: z.literal("tool-execution"),
  id: z.string().min(1),
  call: toolCallSchema,
  origin: toolExecutionOriginSchema,
  startedAt: z.number().int().nonnegative(),
  exchanges: z.array(inputExchangeSchema).optional(),
  outcome: z.discriminatedUnion("status", [
    z.strictObject({ status: z.literal("started") }),
    z.strictObject({
      status: z.literal("input-required"),
      request: inputRequestSchema,
      state: z.json().optional(),
    }),
    z.strictObject({
      status: z.literal("completed"),
      completedAt: z.number().int().nonnegative(),
      result: persistedToolResultSchema,
    }),
  ]),
});

export type ToolCall = z.infer<typeof toolCallSchema>;
export type ToolExecution = z.infer<typeof toolExecutionSchema>;
export type ToolExecutionOrigin = z.infer<typeof toolExecutionOriginSchema>;

const VIEW_PARAMS_MAX_LENGTH = 20_000;
/**
 * Where a view's content comes from. Views are reopened from this after a
 * restart, so the conversation never holds a stale copy of their state.
 */
export const conversationViewSourceSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("extension"),
    extensionId: z.string().min(1),
    viewId: z.string().min(1),
    icon: presetIconSchema,
    params: z
      .json()
      .refine(
        (params) => JSON.stringify(params).length <= VIEW_PARAMS_MAX_LENGTH,
        "View parameters are too large. Save an ID and read the rest from extension state.",
      ),
  }),
  z.strictObject({
    type: z.literal("app"),
    connectionId: z.uuid(),
    toolName: z.string().min(1),
    resourceUri: z.string().startsWith("ui://"),
    /** The call the app presents. It has parts the model does not see. */
    arguments: z.record(z.string(), z.json()),
    result: z.json(),
  }),
]);
export type ConversationViewSource = z.infer<
  typeof conversationViewSourceSchema
>;

export const conversationViewSchema = z.strictObject({
  kind: z.literal("view"),
  id: z.uuid(),
  executionId: z.string().min(1),
  createdAt: z.number().int().nonnegative(),
  /** Names the view when its source is unavailable. */
  label: z.string().min(1),
  source: conversationViewSourceSchema,
});
export type ConversationView = z.infer<typeof conversationViewSchema>;

export const conversationEntrySchema = z.union([
  conversationViewSchema,
  conversationMessageSchema,
  extensionConversationEventSchema,
  appConversationEventSchema,
  toolExecutionSchema,
]);

export const pendingAgentTurnSchema = z.strictObject({
  triggerEventId: z.string().min(1),
  createdAt: z.number().int().nonnegative(),
});

export type ConversationMessage = z.infer<typeof conversationMessageSchema>;
export type ConversationEntry = z.infer<typeof conversationEntrySchema>;
export type ExtensionConversationEvent = z.infer<
  typeof extensionConversationEventSchema
>;
export type PendingAgentTurn = z.infer<typeof pendingAgentTurnSchema>;

export type EventTurnOutcome =
  | { disposition: "silent" }
  | {
      disposition: "respond";
      content: string;
      sources?: z.infer<typeof sourceCitationSchema>[];
    };

export function isConversationMessage(
  entry: ConversationEntry,
): entry is ConversationMessage {
  return "role" in entry;
}

export function isExtensionConversationEvent(
  entry: ConversationEntry,
): entry is ExtensionConversationEvent {
  return "kind" in entry && entry.kind === "extension-event";
}

export function isConversationView(
  entry: ConversationEntry,
): entry is ConversationView {
  return "kind" in entry && entry.kind === "view";
}

function visibleInputs(execution: ToolExecution): ConversationInputItem[] {
  const { id: executionId, exchanges = [], outcome } = execution;
  const questions: Pick<ConversationInputItem, "request" | "response">[] = [
    ...exchanges,
    ...(outcome.status === "input-required" ? [outcome] : []),
  ];
  return questions.map(({ request, response }, index) => ({
    kind: "input",
    id: `${executionId}:${index}`,
    executionId,
    index,
    request,
    ...(response ? { response } : {}),
  }));
}

function visibleMessage({
  references,
  ...message
}: ConversationMessage): ConversationItem {
  if (message.role === "assistant")
    return { ...message, ...citedResponse(message.content, message.sources) };
  return {
    ...message,
    ...(references
      ? {
          references: references.map(({ text: _text, ...reference }) => reference),
        }
      : {}),
  };
}

function visibleItems(entry: ConversationEntry): ConversationItem[] {
  if (isConversationMessage(entry)) return [visibleMessage(entry)];
  if (isToolExecution(entry)) return visibleInputs(entry);
  if (!isConversationView(entry)) return [];
  const { id, label, source } = entry;
  return [
    source.type === "extension"
      ? { kind: "view", id, label, type: "extension", icon: source.icon }
      : { kind: "view", id, label, type: "app" },
  ];
}

export function projectVisibleConversation(
  entries: readonly ConversationEntry[],
): ConversationItem[] {
  // Walk backward so tool history and extension events never displace messages.
  const visible: ConversationItem[] = [];
  for (
    let i = entries.length - 1;
    i >= 0 && visible.length < VISIBLE_MESSAGE_LIMIT;
    i--
  ) {
    const entry = entries[i];
    if (entry) visible.push(...visibleItems(entry).reverse());
  }
  return visible.slice(0, VISIBLE_MESSAGE_LIMIT).reverse();
}

export function isToolExecution(
  entry: ConversationEntry,
): entry is ToolExecution {
  return "kind" in entry && entry.kind === "tool-execution";
}
