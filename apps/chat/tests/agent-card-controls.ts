import React, { act, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import type { SerializedSlotState } from "@vokality/ragdoll-extensions";
import {
  ControlledSlotBar,
  useVisibleSlots,
} from "@vokality/ragdoll-extensions/ui";
import type { SlotInfo } from "../shared/extensions.ts";
import { AppToolService } from "../electron/services/app-tool-service.ts";
import { ExtensionCardService } from "../electron/services/extension-card-service.ts";
import { ExtensionSlotService } from "../src/application/extension-slot-service.ts";
import { useExtensionSlots } from "../src/hooks/use-extension-slots.ts";
import { CharacterView } from "../src/components/character-view.tsx";
import {
  createFakeConversationBubblesProps,
  createFakeElectronAPI,
  mustElement,
  mustQuery,
} from "./fixture-fakes.ts";
import "../src/styles/global.css";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

const metadata: SlotInfo[] = [
  {
    slotId: "tasks.main",
    instanceId: "tasks-1",
    extensionId: "tasks",
    label: "Tasks",
    icon: "checklist",
    priority: 1,
  },
  {
    slotId: "timer.main",
    instanceId: "timer-1",
    extensionId: "timer",
    label: "Timer",
    icon: "timer",
    priority: 0,
  },
];
const state: SerializedSlotState = {
  visible: true,
  badge: null,
  panel: {
    type: "list",
    title: "Example",
    items: [],
    emptyMessage: "No items",
  },
};
const listeners = new Set<(slotId: string | null) => void>();
const cards = new ExtensionCardService(
  { getAllSlots: () => metadata, getSlotState: () => state },
  (id) => {
    for (const listener of listeners) listener(id);
  },
);
let extensionCalls = 0;
const tools = new AppToolService(
  {
    getTools: () => [],
    getToolsForExtension: () => [],
    executeTool: async () => {
      extensionCalls++;
      return { success: true };
    },
  },
  cards,
);
const service = new ExtensionSlotService(
  createFakeElectronAPI({
    getExtensionSlots: async () => structuredClone(metadata),
    getSlotState: async () => structuredClone(state),
    getActiveExtensionCard: async () => cards.getActive(),
    selectExtensionCard: async (id) => {
      cards.select(id);
      return { success: true };
    },
    onActiveExtensionCardChanged: (callback) => {
      listeners.add(callback);
      return () => {
        listeners.delete(callback);
      };
    },
  }),
  (error) => {
    throw error;
  },
);
const ready = () => {};
const conversation = createFakeConversationBubblesProps({
  items: [
    {
      id: "agent-card-controls-1",
      role: "assistant",
      content: "Your conversation stays visible.",
    },
  ],
  isStreaming: false,
});

function Sample() {
  const slots = useExtensionSlots(service);
  const visible = useVisibleSlots(slots);
  const selected = useSyncExternalStore(
    service.subscribe,
    service.getActiveCardSnapshot,
  );
  return React.createElement(
    "main",
    { style: { display: "flex", flexDirection: "column", height: 600 } },
    React.createElement(ControlledSlotBar, {
      slots,
      activeSlotId: selected,
      onSlotClick: service.selectCard,
    }),
    React.createElement(CharacterView, {
      watchActivity: () => () => {},
      activeSlot: visible.find((slot) => slot.id === selected) ?? null,
      onClosePanel: () => {
        void service.selectCard(null);
      },
      conversation,
      themeId: "default",
      variantId: "human",
      onControllerReady: ready,
      onEventSubscriberError: (error) => {
        throw error;
      },
    }),
    React.createElement("textarea", {
      "aria-label": "Message",
      style: { height: 50, flexShrink: 0 },
    }),
  );
}

const root = createRoot(mustElement("root"));
try {
  await act(async () => root.render(React.createElement(Sample)));
  const canvas = document.querySelector("canvas");
  await act(async () => {
    await tools.executeTool("lumen_open_card", { slotId: "tasks.main" });
  });
  check(
    document.querySelector(".inline-slot-panel"),
    "Agent did not open a card",
  );
  check(
    mustQuery('[aria-label="Tasks"]').getAttribute("aria-pressed") === "true",
    "Toolbar missed agent selection",
  );
  check(
    document.querySelector("canvas") === canvas,
    "Opening replaced character canvas",
  );
  const composer = mustQuery<HTMLTextAreaElement>("textarea");
  await act(async () => {
    composer.focus();
  });
  check(document.activeElement === composer, "Card blocks chat");
  await act(async () =>
    mustQuery<HTMLButtonElement>('[aria-label="Timer"]').click(),
  );
  check(
    cards.getActive() === "timer.main",
    "Manual selection did not reach app state",
  );
  await act(async () => {
    await tools.executeTool("lumen_close_card", {});
  });
  check(
    !document.querySelector(".inline-slot-panel"),
    "Agent did not close the manually selected card",
  );
  await act(async () => {
    await tools.executeTool("listTasks", {});
  });
  check(
    !document.querySelector(".inline-slot-panel") && extensionCalls === 1,
    "Extension action is coupled to card presentation",
  );
  await act(async () => {
    await tools.executeTool("lumen_open_card", { slotId: "tasks.main" });
  });
  await act(async () =>
    mustQuery<HTMLButtonElement>(
      '.inline-slot-panel [aria-label="Close"]',
    ).click(),
  );
  check(cards.getActive() === null, "Manual close did not reach app state");
  await act(async () => root.unmount());
  check(listeners.size === 0, "Card subscription survived unmount");
  mustElement("result").textContent =
    "PASS: agent open/close, manual synchronization, independent extension actions, persistent character and usable chat";
} catch (error) {
  mustElement("result").textContent =
    `FAIL: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`;
  throw error;
}
