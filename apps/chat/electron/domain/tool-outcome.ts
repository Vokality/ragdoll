import type { JsonValue, PanelProgress } from "@vokality/ragdoll-extensions";
import type { SourceCitation } from "../../shared/conversation.js";
import type {
  ApprovalRequest,
  InputRequest,
} from "../../shared/tool-input.js";
import type { ConversationViewSource, InputExchange } from "./conversation.js";

/** A finished tool call. */
export interface AgentToolResult {
  status?: undefined;
  success: boolean;
  data?: unknown;
  error?: string;
  /** Whether an agent should correct the call and retry this tool. */
  retryable?: boolean;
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
  sources?: undefined;
}

export type AgentToolOutcome = AgentToolResult | AgentToolInputRequired;

/** Caller-supplied parts of one tool call. */
export interface AgentToolCallOptions {
  signal?: AbortSignal;
  onProgress?: (progress: PanelProgress) => void;
  /** Questions this call already asked, oldest first, with their answers. */
  exchanges?: readonly InputExchange[];
}

export function isApproved(exchanges: readonly InputExchange[] = []): boolean {
  return exchanges.some(
    ({ request, response }) =>
      request.kind === "approval" && response.action === "approve",
  );
}

const DETAIL_LIMIT = 12;
const DETAIL_VALUE_LENGTH = 600;

/** Show the exact arguments, so approval never rests on a tool's own summary. */
export function approvalDetails(
  args: Record<string, unknown>,
): ApprovalRequest["details"] {
  const entries = Object.entries(args);
  const details = entries.slice(0, DETAIL_LIMIT).map(([label, value]) => {
    const text =
      typeof value === "string" ? value : (JSON.stringify(value) ?? "");
    return {
      label,
      value:
        text.length > DETAIL_VALUE_LENGTH
          ? `${text.slice(0, DETAIL_VALUE_LENGTH)}… (${text.length - DETAIL_VALUE_LENGTH} more characters)`
          : text,
    };
  });
  if (entries.length > DETAIL_LIMIT)
    details.push({
      label: "More",
      value: `${entries.length - DETAIL_LIMIT} more values are not shown`,
    });
  return details;
}
