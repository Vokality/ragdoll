import { useCallback, useSyncExternalStore } from "react";
import { EmbeddedPanel } from "@vokality/ragdoll-extensions/ui";
import type { ConversationViewItem } from "../../shared/conversation";
import type { ConversationPanelService } from "../application/conversation-panel-service";
import "./conversation-items.css";

type ExtensionView = Extract<ConversationViewItem, { type: "extension" }>;

/** A live extension panel placed in the conversation by a tool. */
export function ConversationPanel({
  view: { id, label, icon },
  panels,
}: {
  view: ExtensionView;
  panels: ConversationPanelService;
}) {
  const subscribe = useCallback(
    (listener: () => void) => panels.subscribe(id, listener),
    [panels, id],
  );
  const current = useSyncExternalStore(subscribe, () => panels.getSnapshot(id));
  return (
    // Panels can update many times a minute. Announcing each change would talk
    // over the conversation.
    <div className="conversation-panel" aria-live="off">
      {current.status === "ready" ? (
        <EmbeddedPanel panel={current.panel} icon={icon} />
      ) : (
        <p className="conversation-note">
          {current.status === "loading"
            ? `Loading ${label}…`
            : `${label} isn’t available. It may have been deleted, or its extension is off.`}
        </p>
      )}
    </div>
  );
}
