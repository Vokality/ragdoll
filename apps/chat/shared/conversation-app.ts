import type { JsonValue } from "@vokality/ragdoll-extensions";
import { z } from "zod";
import type { ApprovalRequest } from "./tool-input.js";

/** An app from a connection, ready to show inside the conversation. */
export interface ConversationApp {
  /** Serves the app's page. Its own, so apps cannot reach Lumen or each other. */
  origin: string;
  connectionName: string;
  /** The tool call that opened it. Lumen passes these on without reading them. */
  tool: JsonValue;
  arguments: Record<string, JsonValue>;
  result: JsonValue;
  prefersBorder: boolean;
}

export type ConversationAppState =
  | { status: "waiting" }
  | { status: "ready"; app: ConversationApp }
  | {
      status: "unavailable";
      reason: string;
      /** False when the user has to change something in Settings first. */
      canRetry: boolean;
    };

export const appToolCallSchema = z.strictObject({
  name: z.string().min(1),
  arguments: z.record(z.string(), z.json()),
});
export type AppToolCall = z.infer<typeof appToolCallSchema>;

export const appApprovalSchema = z.enum(["once", "always"]);
export type AppApproval = z.infer<typeof appApprovalSchema>;

export type AppToolOutcome =
  | { status: "completed"; result: JsonValue }
  | { status: "approval-required"; request: ApprovalRequest }
  | { status: "failed"; error: string };

const APP_CONTEXT_LIMIT = 20_000;
/** What an app wants the model to know about its current state. */
export const appContextSchema = z
  .strictObject({
    content: z.array(z.json()).optional(),
    structuredContent: z.record(z.string(), z.json()).optional(),
  })
  .refine(
    (context) => JSON.stringify(context).length <= APP_CONTEXT_LIMIT,
    "Context is too large",
  );
export type AppContext = z.infer<typeof appContextSchema>;

export const appResourceUriSchema = z.string().startsWith("ui://").max(2_000);
