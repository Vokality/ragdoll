import { parseFormValues } from "@vokality/ragdoll-extensions";
import type {
  InputRequest,
  InputResponse,
  InputTarget,
} from "../../shared/tool-input.js";
import {
  isToolExecution,
  replaceEntry,
  type ConversationEntry,
  type ToolExecution,
} from "./conversation.js";

/** Reject an answer to a different kind of question, and clean form values. */
function checkResponse(
  request: InputRequest,
  response: InputResponse,
): InputResponse {
  if (response.action === "decline") return response;
  if (request.kind === "form" && response.action === "submit") {
    const submission = parseFormValues(request.fields, response.values);
    if (!submission.success)
      throw new Error(Object.values(submission.errors).join(". "));
    return { action: "submit", values: submission.values };
  }
  if (request.kind === "approval" && response.action === "approve")
    return {
      action: "approve",
      remember: request.canRemember && response.remember,
    };
  throw new Error("This answer does not match the question.");
}

/**
 * Record an answer. Returns the call to finish, or undefined when the user
 * declined and nothing is left to run. The call becomes `started` in the same
 * change, so a crash before it finishes is recorded as an unknown outcome.
 */
export function answerQuestion(
  entries: ConversationEntry[],
  { executionId, index }: InputTarget,
  response: InputResponse,
  now: number,
): ToolExecution | undefined {
  const execution = entries.find(
    (entry): entry is ToolExecution =>
      isToolExecution(entry) && entry.id === executionId,
  );
  if (
    execution?.outcome.status !== "input-required" ||
    (execution.exchanges?.length ?? 0) !== index
  )
    throw new Error("This question was already answered or is no longer open.");
  const { request, state } = execution.outcome;
  const answer = checkResponse(request, response);
  const exchanges = [
    ...(execution.exchanges ?? []),
    { request, response: answer, ...(state === undefined ? {} : { state }) },
  ];
  if (answer.action === "decline") {
    replaceEntry(entries, execution, {
      ...execution,
      exchanges,
      outcome: {
        status: "completed",
        completedAt: now,
        result: {
          success: false,
          error:
            "The user declined, so nothing was done. Do not try again unless they ask.",
        },
      },
    });
    return undefined;
  }
  return replaceEntry(entries, execution, {
    ...execution,
    exchanges,
    outcome: { status: "started" },
  });
}

/** A new message replaces any open question. The waiting calls never run. */
export function dismissQuestions(
  entries: ConversationEntry[],
  now: number,
): void {
  for (const entry of entries) {
    if (!isToolExecution(entry) || entry.outcome.status !== "input-required")
      continue;
    replaceEntry(entries, entry, {
      ...entry,
      outcome: {
        status: "completed",
        completedAt: now,
        result: {
          success: false,
          error:
            "The user sent a message instead of answering, so nothing was done. Follow their message.",
        },
      },
    });
  }
}
