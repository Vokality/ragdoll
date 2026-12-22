import { expect, test } from "bun:test";
import type { SerializedSlotState } from "@vokality/ragdoll-extensions";
import type { ConversationViewChange } from "../../shared/conversation";
import { ConversationPanelService } from "./conversation-panel-service";

const list = (title: string): SerializedSlotState => ({
  badge: null,
  visible: true,
  panel: { type: "list", title, items: [] },
});

test("keeps an update that arrives before the first read finishes", async () => {
  const read = Promise.withResolvers<SerializedSlotState | null>();
  const listeners = new Set<(change: ConversationViewChange) => void>();
  const panels = new ConversationPanelService(
    {
      getConversationView: () => read.promise,
      executeViewAction: async () => ({ success: true }),
      onConversationViewChanged: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    (error) => {
      throw error;
    },
  );
  const stop = panels.subscribe("view", () => {});
  for (const listener of listeners)
    listener({ id: "view", state: list("Newer") });
  read.resolve(list("Older"));
  await Bun.sleep(0);
  expect(panels.getSnapshot("view")).toMatchObject({
    status: "ready",
    panel: { title: "Newer" },
  });
  stop();
  expect(listeners.size).toBe(0);
});
