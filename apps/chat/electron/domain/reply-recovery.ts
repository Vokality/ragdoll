import type { ChatRequest, SourceCitation } from "../../shared/conversation.js";
import {
  isConversationMessage,
  isToolExecution,
  replaceEntry,
  type ConversationEntry,
  type ConversationMessage,
} from "./conversation.js";
import { dismissQuestions } from "./tool-input.js";

/** Retry only the current attempt. An earlier tool may have committed a remote effect. */
export function admitQuestion(
  entries: ConversationEntry[],
  request: ChatRequest,
  questionId: string,
  material: Pick<ConversationMessage, "attachments" | "references">,
) {
  const latest = lastMessage(entries);
  if ("content" in request) {
    if (latest) forgetRecovery(entries, latest);
    dismissQuestions(entries, Date.now());
    entries.push({
      id: questionId,
      role: "user",
      content: request.content.trim(),
      ...material,
    });
    return;
  }
  const recovery = latest?.recovery;
  if (
    !latest ||
    recovery?.kind !== "retry" ||
    recovery.request.attemptId !== request.attemptId ||
    recovery.request.messageId !== request.messageId ||
    !canRetry(entries, request.messageId)
  ) {
    throw new Error("This reply is no longer available to retry.");
  }
  forgetRecovery(entries, latest);
}

function forgetRecovery(
  entries: ConversationEntry[],
  message: ConversationMessage,
): void {
  if (!message.recovery) return;
  const { recovery: _, ...rest } = message;
  replaceEntry(entries, message, rest);
}

/**
 * What tools already found for the reply to the last message. A reply that
 * stopped for a question can still cite it when it continues.
 */
export function replySources(
  entries: readonly ConversationEntry[],
): SourceCitation[] {
  const question = entries
    .map((entry) => isConversationMessage(entry) && entry.role === "user")
    .lastIndexOf(true);
  return entries
    .slice(question + 1)
    .flatMap((entry) =>
      isToolExecution(entry) &&
      entry.origin.type === "user" &&
      entry.outcome.status === "completed"
        ? (entry.outcome.result.sources ?? [])
        : [],
    );
}

function lastMessage(entries: ConversationEntry[]) {
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (entry && isConversationMessage(entry)) return entry;
  }
  return undefined;
}

function canRetry(entries: ConversationEntry[], questionId: string) {
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (!entry) continue;
    if (isToolExecution(entry)) return false;
    if (isConversationMessage(entry)) {
      if (entry.role === "user") return entry.id === questionId;
      if (!entry.incomplete && entry.phase !== "commentary") return false;
    }
  }
  return false;
}

export function interruptReply(
  entries: ConversationEntry[],
  questionId: string,
  partial: string,
  responseId: string,
) {
  if (partial)
    entries.push({
      id: responseId,
      role: "assistant",
      content: partial,
      incomplete: true,
    });
  const latest = lastMessage(entries);
  if (!latest) return;
  replaceEntry(entries, latest, {
    ...latest,
    recovery: canRetry(entries, questionId)
      ? {
          kind: "retry",
          request: {
            messageId: questionId,
            attemptId: globalThis.crypto.randomUUID(),
          },
        }
      : { kind: "review" },
  });
}
