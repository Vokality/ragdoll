import { z } from "zod";
import type {
  PresetIconName,
  SerializedSlotState,
} from "@vokality/ragdoll-extensions/slots";
import {
  attachmentSchema,
  MAX_ATTACHMENTS,
  MAX_REFERENCES,
  messageReferenceSchema,
  referenceTargetSchema,
} from "./message-materials.js";
import type { ConversationInputItem } from "./tool-input.js";

/** The renderer shows this many recent items, including any live assistant bubble. */
export const VISIBLE_MESSAGE_LIMIT = 100;

export const sourceCitationSchema = z.strictObject({
  url: z.url().refine((value) => {
    const url = new URL(value);
    return (
      (url.protocol === "https:" || url.protocol === "http:") &&
      !url.username &&
      !url.password
    );
  }, "Source must be a public HTTP(S) link"),
  title: z.string().trim().min(1),
});
export type SourceCitation = z.infer<typeof sourceCitationSchema>;

const retryReplySchema = z.strictObject({
  messageId: z.uuid(),
  attemptId: z.uuid(),
});
export type RetryReply = z.infer<typeof retryReplySchema>;
/**
 * A new message. The window picks its ID, so it can show the message before it
 * is saved. Files are added first and named here by ID.
 */
const newMessageSchema = z
  .strictObject({
    id: z.uuid(),
    content: z.string().trim().max(10_000),
    attachmentIds: z.array(z.uuid()).max(MAX_ATTACHMENTS),
    references: z.array(referenceTargetSchema).max(MAX_REFERENCES),
  })
  .refine((draft) => !isEmptyDraft(draft), "Message is empty");
export type NewMessage = z.infer<typeof newMessageSchema>;
export type ChatDraft = Omit<NewMessage, "id">;
export const chatRequestSchema = z.union([newMessageSchema, retryReplySchema]);
export type ChatRequest = z.infer<typeof chatRequestSchema>;

export function isEmptyDraft(draft: {
  content: string;
  attachmentIds: readonly string[];
  references: readonly unknown[];
}): boolean {
  return (
    !draft.content.trim() &&
    draft.attachmentIds.length === 0 &&
    draft.references.length === 0
  );
}
export type ChatSendResult =
  { success: true } | { success: false; error: string; saved?: true };

export const chatMessageSchema = z.strictObject({
  id: z.string().min(1),
  role: z.enum(["user", "assistant"]),
  incomplete: z.literal(true).optional(),
  recovery: z
    .discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("retry"), request: retryReplySchema }),
      z.strictObject({ kind: z.literal("review") }),
    ])
    .optional(),
  content: z.string(),
  phase: z.enum(["commentary", "final_answer"]).nullable().optional(),
  sources: z.array(sourceCitationSchema).optional(),
  attachments: z.array(attachmentSchema).optional(),
  references: z.array(messageReferenceSchema).optional(),
});
export type ChatMessageDto = z.infer<typeof chatMessageSchema>;

/** A live panel or app that a tool placed in the conversation. */
export type ConversationViewItem = {
  kind: "view";
  id: string;
  label: string;
} & ({ type: "extension"; icon: PresetIconName } | { type: "app" });

/** Everything the conversation shows, in order. */
export type ConversationItem =
  ChatMessageDto | ConversationViewItem | ConversationInputItem;

export function isChatMessage(item: ConversationItem): item is ChatMessageDto {
  return "role" in item;
}

export interface ConversationViewChange {
  id: string;
  /** Null while the view's extension is off or its subject is gone. */
  state: SerializedSlotState | null;
}

export type AgentResponse = Pick<
  ChatMessageDto,
  "content" | "phase" | "sources"
>;
