import { z } from "zod";

/** The renderer shows this window, including any live assistant bubble. */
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
export const chatRequestSchema = z.union([
  z.string().trim().min(1).max(10_000),
  retryReplySchema,
]);
export type ChatRequest = z.infer<typeof chatRequestSchema>;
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
});
export type ChatMessageDto = z.infer<typeof chatMessageSchema>;
export type AgentResponse = Pick<
  ChatMessageDto,
  "content" | "phase" | "sources"
>;
