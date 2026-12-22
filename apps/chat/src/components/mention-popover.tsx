import { useEffect, useRef } from "react";
import type { ReferenceSuggestion } from "../../shared/message-materials";
import type { MentionList } from "../hooks/use-mentions";
import { ReferenceIcon } from "./message-materials";

/** Matching items. The message field keeps focus and moves the selection. */
export function MentionPopover({
  list,
  onPick,
}: {
  list: MentionList;
  onPick: (item: ReferenceSuggestion) => void;
}) {
  const { items, activeIndex, mention } = list;
  const activeRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, items]);
  if (!items.length)
    return (
      <div className="mention-popover" role="status">
        <p>
          {mention.query
            ? `No items match “${mention.query}”.`
            : "Notes, tasks and other items from your extensions will show up here."}
        </p>
      </div>
    );
  return (
    <div className="mention-popover">
      <div id={list.id} role="listbox" aria-label="Items to mention">
        {items.map((item, index) => {
          const active = index === activeIndex;
          return (
            <div
              key={`${item.extensionId}:${item.providerId}:${item.itemId}`}
              ref={active ? activeRef : undefined}
              id={list.optionId(index)}
              role="option"
              tabIndex={-1}
              aria-selected={active}
              className="mention-option"
              // Keep the caret in the message field.
              onMouseDown={(event) => event.preventDefault()}
              onMouseMove={() => {
                if (!active) list.setActiveIndex(index);
              }}
              onClick={() => onPick(item)}
            >
              <ReferenceIcon icon={item.icon} />
              <span className="material-name">
                {item.title}
                {item.detail && <small>{item.detail}</small>}
              </span>
              <span>{item.label}</span>
            </div>
          );
        })}
      </div>
      <span className="sr-only" role="status">
        {items.length === 1 ? "1 item found" : `${items.length} items found`}
      </span>
    </div>
  );
}
