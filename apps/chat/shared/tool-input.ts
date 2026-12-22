import {
  formFieldsSchema,
  formValuesSchema,
} from "@vokality/ragdoll-extensions/slots";
import { z } from "zod";

const formRequestSchema = z.strictObject({
  kind: z.literal("form"),
  message: z.string().min(1),
  fields: formFieldsSchema,
  submitLabel: z.string().min(1).optional(),
});
const approvalRequestSchema = z.strictObject({
  kind: z.literal("approval"),
  message: z.string().min(1),
  /** What will be sent, so the user can check it before allowing the action. */
  details: z.array(z.strictObject({ label: z.string(), value: z.string() })),
  /** Whether the user may allow every later call to the same tool. */
  canRemember: z.boolean(),
});

/** A question one tool call is waiting on. */
export const inputRequestSchema = z.discriminatedUnion("kind", [
  formRequestSchema,
  approvalRequestSchema,
]);
export type InputRequest = z.infer<typeof inputRequestSchema>;
export type ApprovalRequest = z.infer<typeof approvalRequestSchema>;

export const inputResponseSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("submit"), values: formValuesSchema }),
  z.strictObject({ action: z.literal("approve"), remember: z.boolean() }),
  z.strictObject({ action: z.literal("decline") }),
]);
export type InputResponse = z.infer<typeof inputResponseSchema>;

/** Identifies one question. A call may ask more than one, in order. */
export const inputTargetSchema = z.strictObject({
  executionId: z.uuid(),
  index: z.number().int().nonnegative(),
});
export type InputTarget = z.infer<typeof inputTargetSchema>;

/** A question as the conversation shows it, before and after its answer. */
export interface ConversationInputItem extends InputTarget {
  kind: "input";
  id: string;
  request: InputRequest;
  response?: InputResponse;
}
