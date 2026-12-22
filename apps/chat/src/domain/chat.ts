import {
  isChatMessage,
  VISIBLE_MESSAGE_LIMIT,
  type ChatMessageDto,
  type ConversationItem,
} from "../../shared/conversation";
export type ChatMessage = ChatMessageDto;
export type ChatRole = ChatMessage["role"];

/**
 * Compute the subset of the conversation that should be visible in the UI.
 * Includes the current streaming assistant response if provided.
 */
export function getVisibleItems(
  items: ConversationItem[],
  streamingMessage?: ChatMessage | null,
): ConversationItem[] {
  const history = streamingMessage ? [...items, streamingMessage] : items;
  return history.slice(-VISIBLE_MESSAGE_LIMIT);
}

/** How the user can continue after an interrupted reply. */
export function getRecovery(
  items: readonly ConversationItem[],
): ChatMessage["recovery"] {
  return items.filter(isChatMessage).at(-1)?.recovery;
}
