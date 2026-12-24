import { useEffect, useRef, useState } from "react";
import {
  isChatMessage,
  type ConversationItem,
} from "../../shared/conversation";
import { SpokenMarkdown } from "./message-markdown";

/** What a screen reader hears when an item is added. */
function describe(item: ConversationItem): string {
  if (isChatMessage(item)) return item.role === "assistant" ? item.content : "";
  if (item.kind === "view") return item.label;
  return item.response ? "" : item.request.message;
}

/**
 * Announces what Lumen added once the reply is complete. A live region around
 * the streamed text would start over with every few characters.
 */
export function ReplyAnnouncer({
  items,
  isStreaming,
}: {
  items: readonly ConversationItem[];
  isStreaming: boolean;
}) {
  const [announcement, setAnnouncement] = useState({ id: "", content: "" });
  const announced = useRef(new Set(items.map(({ id }) => id)));
  useEffect(() => {
    if (isStreaming) return;
    const added = items.filter(
      (item) => !announced.current.has(item.id) && describe(item),
    );
    announced.current = new Set(items.map(({ id }) => id));
    const latest = added.at(-1);
    if (!latest) return;
    setAnnouncement({
      id: latest.id,
      content: added.map(describe).join("\n\n"),
    });
  }, [items, isStreaming]);
  // Nothing is left to read once the chat is cleared.
  const isShown = items.some(({ id }) => id === announcement.id);
  return (
    <div className="sr-only" role="status">
      {/* New elements are read even when two replies have the same words. */}
      <SpokenMarkdown
        key={announcement.id}
        content={isShown ? announcement.content : ""}
      />
    </div>
  );
}
