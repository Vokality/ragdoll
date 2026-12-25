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
import { conversationEventInputSchema } from "../../shared/conversation-event.js";
import { presetIconSchema, scheduleSchema } from "@vokality/ragdoll-extensions";
import { z } from "zod";

export { conversationEventInputSchema };

// Assign IDs once when loading history written before message identities existed.
export const conversationMessageSchema = chatMessageSchema.extend({
  id: chatMessageSchema.shape.id.default(() => globalThis.crypto.randomUUID()),
  /** Items keep the text the user sent, even if they change later. */
  references: z
    .array(messageReferenceSchema.extend({ text: z.string() }))
    .optional(),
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

const appEventSchema = extensionConversationEventSchema
  .omit({ extensionId: true, requiredToolName: true })
  .extend({ kind: z.literal("app-event") });
/** One run of a scheduled action. The payload keeps what Lumen was asked then. */
const scheduledRunEventSchema = appEventSchema.extend({
  type: z.literal("app.scheduled"),
  payload: z.strictObject({
    actionId: z.uuid(),
    title: z.string(),
    instructions: z.string(),
    schedule: scheduleSchema,
  }),
});
export const appConversationEventSchema = z.discriminatedUnion("type", [
  appEventSchema.extend({ type: z.enum(["app.onboarding", "app.focused"]) }),
  scheduledRunEventSchema,
]);
export type AppConversationEvent = Readonly<
  z.infer<typeof appConversationEventSchema>
>;
export type ScheduledRunEvent = Readonly<
  z.infer<typeof scheduledRunEventSchema>
>;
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
  noEffect: z.boolean().optional(),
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
export type ToolExecution = Readonly<z.infer<typeof toolExecutionSchema>>;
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
export type ConversationView = Readonly<z.infer<typeof conversationViewSchema>>;

type ConversationEntryValue =
  | Readonly<z.infer<typeof conversationViewSchema>>
  | Readonly<z.infer<typeof conversationMessageSchema>>
  | Readonly<z.infer<typeof extensionConversationEventSchema>>
  | Readonly<z.infer<typeof appConversationEventSchema>>
  | Readonly<z.infer<typeof toolExecutionSchema>>;

/**
 * Saved entries never change in place. `replaceEntry` swaps in a new one.
 * Dispatches directly on `kind` in O(1) instead of retrying a 5-branch union.
 */
export const conversationEntrySchema: z.ZodType<ConversationEntryValue> = z
  .unknown()
  .transform((raw, ctx): ConversationEntryValue => {
    const kind =
      raw && typeof raw === "object" ? Reflect.get(raw, "kind") : undefined;
    const schema =
      kind === "view"
        ? conversationViewSchema
        : kind === "extension-event"
          ? extensionConversationEventSchema
          : kind === "app-event"
            ? appConversationEventSchema
            : kind === "tool-execution"
              ? toolExecutionSchema
              : kind === undefined
                ? conversationMessageSchema
                : undefined;
    if (!schema) {
      ctx.addIssue({
        code: "custom",
        message: `Unsupported conversation entry kind: ${String(kind)}`,
      });
      return z.NEVER;
    }
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        ctx.addIssue({ ...issue });
      }
      return z.NEVER;
    }
    return parsed.data;
  });

export const pendingAgentTurnSchema = z.strictObject({
  triggerEventId: z.string().min(1),
  createdAt: z.number().int().nonnegative(),
});

export type ConversationMessage = Readonly<
  z.infer<typeof conversationMessageSchema>
>;
export type ConversationEntry = z.infer<typeof conversationEntrySchema>;
export type ExtensionConversationEvent = Readonly<
  z.infer<typeof extensionConversationEventSchema>
>;
export type PendingAgentTurn = z.infer<typeof pendingAgentTurnSchema>;

export type EventTurnOutcome =
  | { disposition: "silent" }
  | {
      disposition: "respond";
      content: string;
      sources?: z.infer<typeof sourceCitationSchema>[];
    };

/** Puts a changed entry in the place of a saved one. */
export function replaceEntry<Entry extends ConversationEntry>(
  entries: ConversationEntry[],
  saved: Entry,
  changed: Entry,
): Entry {
  const index = entries.indexOf(saved);
  if (index === -1) throw new Error("This part of the chat no longer exists.");
  entries[index] = changed;
  return changed;
}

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

export function isScheduledRun(
  entry: ConversationEntry,
): entry is ScheduledRunEvent {
  return (
    "kind" in entry &&
    entry.kind === "app-event" &&
    entry.type === "app.scheduled"
  );
}

/**
 * What one turn may read. An event still waiting for its own turn is left out,
 * so this turn does not do that work as well.
 */
export function conversationForTurn(
  {
    conversation,
    pendingAgentTurns,
  }: {
    conversation: readonly ConversationEntry[];
    pendingAgentTurns: readonly PendingAgentTurn[];
  },
  trigger?: AgentConversationEvent,
): ConversationEntry[] {
  const waiting = new Set(pendingAgentTurns.map((job) => job.triggerEventId));
  if (trigger) waiting.delete(trigger.id);
  return conversation.filter((entry) => !waiting.has(entry.id));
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
          references: references.map(
            ({ text: _text, ...reference }) => reference,
          ),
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
