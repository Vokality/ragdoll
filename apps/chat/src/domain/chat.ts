import {
  isChatMessage,
  VISIBLE_MESSAGE_LIMIT,
  type ChatMessageDto,
  type ConversationItem,
} from "../../shared/conversation";
export type ChatMessage = ChatMessageDto;
export type ChatRole = ChatMessage["role"];
/** The files and items a message shows. */
export type SentMaterials = Pick<ChatMessage, "attachments" | "references">;

/**
 * Compute the subset of the conversation that should be visible in the UI.
 * Messages that are not saved yet follow the saved ones: what the user just
 * sent, then the reply that is arriving.
 */
export function getVisibleItems(
  items: ConversationItem[],
  ...unsaved: (ChatMessage | null)[]
): ConversationItem[] {
  return [
    ...items,
    ...unsaved
      .filter((message) => message !== null)
      .filter((message) => !items.some((item) => item.id === message.id)),
  ].slice(-VISIBLE_MESSAGE_LIMIT);
}

/** How the user can continue after an interrupted reply. */
export function getRecovery(
  items: readonly ConversationItem[],
): ChatMessage["recovery"] {
  return items.filter(isChatMessage).at(-1)?.recovery;
}
