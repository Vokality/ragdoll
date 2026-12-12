import type { ChatRequest } from "../../shared/conversation.js";
import {
  isConversationMessage,
  isToolExecution,
  type ConversationEntry,
} from "./conversation.js";

/** Retry only the current attempt. An earlier tool may have committed a remote effect. */
export function admitQuestion(
  entries: ConversationEntry[],
  request: ChatRequest,
  questionId: string,
) {
  const latest = lastMessage(entries);
  if (typeof request === "string") {
    if (latest) delete latest.recovery;
    entries.push({ id: questionId, role: "user", content: request.trim() });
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
  delete latest.recovery;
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
  latest.recovery = canRetry(entries, questionId)
    ? {
        kind: "retry",
        request: {
          messageId: questionId,
          attemptId: globalThis.crypto.randomUUID(),
        },
      }
    : { kind: "review" };
}
