import type {
  JsonValue,
  PanelProgress,
  ToolInputAnswer,
} from "@vokality/ragdoll-extensions";
import type { SourceCitation } from "../../shared/conversation.js";
import type { InputRequest } from "../../shared/tool-input.js";
import type { ConversationViewSource, InputExchange } from "./conversation.js";

/** A finished tool call. */
export interface AgentToolResult {
  status?: undefined;
  success: boolean;
  data?: unknown;
  /** A receipt to store in place of data that only belongs in this reply. */
  historyData?: JsonValue;
  error?: string;
  /** Whether an agent should correct the call and retry this tool. */
  retryable?: boolean;
  /** A failed call that is known to have changed nothing, so it is safe to repeat. */
  noEffect?: boolean;
  sources?: SourceCitation[];
  /** Shown in the conversation once the call is recorded. */
  view?: { label: string; source: ConversationViewSource };
}

/** A tool call that cannot finish until the user answers. */
export interface AgentToolInputRequired {
  status: "input-required";
  success: false;
  request: InputRequest;
  /** Private progress handed back to the tool with the answer. */
  state?: JsonValue;
  data?: undefined;
  error?: undefined;
  retryable?: undefined;
  noEffect?: undefined;
  sources?: undefined;
}

export type AgentToolOutcome = AgentToolResult | AgentToolInputRequired;

/** Caller-supplied parts of one tool call. */
export interface AgentToolCallOptions {
  signal?: AbortSignal;
  onProgress?: (progress: PanelProgress) => void;
  /** Questions this call already asked, oldest first, with their answers. */
  exchanges?: readonly InputExchange[];
  /** The user did not ask for this turn, so approvals given in advance don't apply. */
  background?: boolean;
}

/** A resumed tool receives the answer to the last form it returned. */
export function submittedForm(
  exchanges: readonly InputExchange[] = [],
): ToolInputAnswer | undefined {
  const last = exchanges.at(-1);
  if (last?.request.kind !== "form" || last.response.action !== "submit")
    return undefined;
  return { values: last.response.values, state: last.state };
}

export function isApproved(exchanges: readonly InputExchange[] = []): boolean {
  return exchanges.some(
    ({ request, response }) =>
      request.kind === "approval" && response.action === "approve",
  );
}
