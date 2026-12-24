import {
  CONVERSATION_EVENT_TYPE_PATTERN,
  REQUIRED_TOOL_NAME_PATTERN,
} from "@vokality/ragdoll-extensions";
import { z } from "zod";

/** An event stays in the chat and goes to the model with every later message. */
const EVENT_PAYLOAD_LIMIT = 64_000;

export const conversationEventInputSchema = z
  .strictObject({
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
  })
  // Checked when an event is published. One that is already saved stays readable.
  .refine(
    ({ payload }) => JSON.stringify(payload).length <= EVENT_PAYLOAD_LIMIT,
    {
      path: ["payload"],
      message: `An event's payload can hold ${EVENT_PAYLOAD_LIMIT.toLocaleString("en-US")} characters of JSON.`,
    },
  );
