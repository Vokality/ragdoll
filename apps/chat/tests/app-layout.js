import { createExtension as createGarden } from "@vokality/ragdoll-extension-garden";
import { companionHost } from "../../../packages/ragdoll-extensions/tests/companion-host.ts";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { App } from "../src/App.tsx";
import { ChatScreen } from "../src/screens/chat-screen.tsx";
import { SetupScreen } from "../src/screens/setup-screen.tsx";
import { LoadingScreen } from "../src/components/loading-screen.tsx";
import { createSlotState } from "@vokality/ragdoll-extensions/ui";
import "../src/styles/global.css";
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const noop = () => {};
const unsub = () => noop;
const reportError = (e) => {
  throw e;
};
const store = (initial) => {
  let value = initial;
  const listeners = new Set();
  return {
    getSnapshot: () => value,
    subscribe: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    set: (next) => {
      value = next;
      listeners.forEach((fn) => fn());
    },
  };
};
const messages = [
  {
    id: "app-layout-1",
    role: "user",
    content: "Help me plan a focused morning.",
  },
  {
    id: "app-layout-2",
    role: "assistant",
    content:
      "Start with the proposal, then take a short break.\n\n- Review the notes\n- Draft the outline\n- Send it when you’re ready",
  },
];
const draftMaterials = {
  attach: async () => {
    throw new Error("Unexpected attachment");
  },
  discard: () => {},
  preview: async () => null,
  search: async () => [],
};
const requests = [];
const chat = store({
  settings: { theme: "default", variant: "human" },
  visibleItems: messages,
  isStreaming: false,
  isLoading: false,
  error: null,
});
Object.assign(chat, {
  onFunctionCall: unsub,
  answerQuestion: async () => {},
  sendMessage: async (request) => {
    requests.push(request);
    return { success: true };
  },
  stopStreaming: async () => {},
  changeTheme: async () => {},
  changeVariant: async () => {},
  clearConversation: async () => true,
  clearError: noop,
});
const experience = store({
  profile: {
    name: "Sam",
    nameDeclined: false,
    longTermSummary: null,
    notes: [
      {
        id: crypto.randomUUID(),
        text: "Prefers quiet mornings",
        tier: "working",
        createdAt: 1,
        lastUsedAt: 1,
      },
    ],
    checkInsEnabled: true,
    revision: 0,
  },
  needsFirstAction: true,
  busy: false,
  error: null,
});
const presentation = store({ offline: false, motion: "full" });
const activity = store(null);
const notificationsBlocked = store(false);
const stoppedExtension = store(null);
let starts = 0;
Object.assign(experience, {
  start: () => {
    starts++;
    return noop;
  },
  watchPresentation: (notify) =>
    presentation.subscribe(() => notify(presentation.getSnapshot())),
  watchActivity: (notify) =>
    activity.subscribe(() => notify(activity.getSnapshot())),
  watchNotificationsBlocked: (notify) =>
    notificationsBlocked.subscribe(() =>
      notify(notificationsBlocked.getSnapshot()),
    ),
  watchStoppedExtension: (notify) =>
    stoppedExtension.subscribe(() => notify(stoppedExtension.getSnapshot())),
  reactions: unsub,
  save: async () => {},
  cancel: async () => {},
  retry: async () => {},
});
const panels = [
  {
    type: "list",
    title: "Tasks",
    items: Array.from({ length: 12 }, (_, i) => ({
      id: String(i),
      label:
        i === 0
          ? "Review the architecture notes and prepare the implementation proposal"
          : "Morning task " + i,
      checkable: true,
      checked: i === 2,
      sublabel: i === 1 ? "Waiting for a reply" : undefined,
      onClick: i === 2 ? undefined : noop,
      onToggle: noop,
    })),
    actions: [{ id: "add", label: "Add task", onClick: noop }],
  },
  {
    type: "list",
    title: "Focus Timer",
    status: { label: "Ready to focus", tone: "default" },
    items: [{ id: "time", label: "25 min", sublabel: "Focus session" }],
    actions: [
      {
        id: "start",
        label: "Start Focus",
        variant: "primary",
        onClick: noop,
      },
    ],
  },
  {
    type: "grid",
    title: "Tic-Tac-Toe",
    columns: 3,
    cells: Array.from({ length: 9 }, (_, i) => ({
      id: String(i),
      label: i % 2 ? "X" : "O",
      onClick: noop,
    })),
    actions: [{ id: "new", label: "New game", onClick: noop }],
  },
  {
    type: "cards",
    title: "Spanish vocabulary",
    progress: { current: 2, total: 12, label: "Review" },
    card: {
      id: "card",
      attemptId: "one",
      front:
        "How would you ask a friend to join you for a walk tomorrow morning?",
      back: "¿Quieres dar un paseo mañana por la mañana?",
      face: "front",
    },
    answerInput: { id: "one" },
    onSubmitAnswer: noop,
    actions: [{ id: "end", label: "End", onClick: noop }],
  },
  {
    type: "canvas",
    title: "Canvas",
    document: {
      id: "drawing",
      revision: 1,
      title: "Morning sketch",
      width: 640,
      height: 480,
      background: "#dceaf3",
      elements: [],
    },
  },
  {
    type: "list",
    title: "Notes",
    items: [
      {
        id: "project",
        label:
          "A long project note title that should wrap neatly inside the card",
        sublabel: "Review the proposal before the next meeting",
        onClick: noop,
      },
    ],
  },
];
const gardenHost = companionHost();
gardenHost.saved.set("state", { growth: 8, recent: [] });
const garden = await gardenHost.start(createGarden());
let committedHabit = "";
panels.push(
  {
    type: "list",
    title: "Habit companion",
    status: { label: "Start small" },
    entry: {
      id: "new-habit",
      label: "Add",
      placeholder: "New daily habit",
      maxLength: 72,
    },
    onSubmit: async (name) => {
      if (name === "Walk") throw new Error("Already added");
      committedHabit = name;
    },
    emptyMessage:
      "Try “Stretch for 5 minutes”. Select a habit to change its schedule.",
  },
  garden.scenePanel(),
  {
    type: "list",
    title: "Weather",
    status: { label: "Paris, Île-de-France, France" },
    scene: {
      sky: "rain",
      night: false,
      caption: { label: "19°C · Rain", detail: "10:00 local time" },
    },
    items: [
      {
        id: "now",
        label: "14°C to 22°C",
        sublabel: "Sunrise 06:00 · Sunset 18:00",
      },
    ],
    actions: ["Places", "°F", "Refresh"].map((label) => ({
      id: label,
      label,
      onClick: noop,
    })),
  },
  {
    type: "list",
    title: "Daily briefing",
    status: { label: "Good morning · Sat, Dec 12" },
    items: [
      { id: "tasks", label: "Tasks", sublabel: "2 open · Review the proposal" },
    ],
    actions: [{ id: "morning", label: "Remind me at 8 am", onClick: noop }],
  },
  { type: "list", title: "Shopping", items: [] },
);
const labels = [
  "Tasks",
  "Timer",
  "Game",
  "Cards",
  "Canvas",
  "Notes",
  "Habits",
  "Virtual garden",
  "Weather",
  "Daily briefing",
  "Lists",
];
const icons = [
  "checklist",
  "timer",
  "grid",
  "bookmark",
  "canvas",
  "notebook",
  "habit",
  "sprout",
  "forecast",
  "briefing",
  "list",
];
const ids = [
  "tasks.main",
  "pomodoro.main",
  "game.main",
  "cards.main",
  "canvas.main",
  "notes.main",
  "habits.main",
  "garden.main",
  "weather-companion.main",
  "daily-briefing.main",
  "working-list.main",
];
const slots = panels.map((panel, i) => ({
  id: ids[i],
  label: labels[i],
  icon: icons[i],
  priority: i,
  state: createSlotState({ visible: true, badge: null, panel }, reportError),
}));
const gardenSlot = slots.find((slot) => slot.id === "garden.main");
garden.subscribe(() => gardenSlot.state.setPanel(garden.scenePanel()));
const selection = store(null);
const extensionSlots = {
  subscribe: selection.subscribe,
  getSnapshot: () => slots,
  getActiveCardSnapshot: selection.getSnapshot,
  selectCard: async (id) => selection.set(id),
  start: async () => {},
  stop: noop,
};
const extensions = {
  loadOverview: async () => ({
    available: [],
    builtIn: [],
    configurable: [],
    disabled: [],
    installed: [],
  }),
};
const connections = {
  subscribe: unsub,
  getSnapshot: () => [],
  start: async () => {},
  stop: noop,
};
const root = createRoot(document.getElementById("root"));
const render = async (screen) =>
  act(async () =>
    root.render(
      screen === "setup"
        ? React.createElement(SetupScreen, {
            service: {
              configureApiKey: async () => ({
                success: false,
                error: "The key could not be verified. Check it and try again.",
              }),
              openApiKeyPage: async () => ({ success: true }),
            },
            onComplete: noop,
            onBack: noop,
            reportError,
          })
        : screen === "loading"
          ? React.createElement(LoadingScreen)
          : React.createElement(ChatScreen, {
              chatService: chat,
              experience,
              characterCommands: { react: noop, execute: noop },
              extensionSlots,
              draftMaterials,
              extensions,
              connections,
              onConfigureProvider: noop,
              reportError,
            }),
    ),
  );
const settle = async () => {
  await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);
};
const check = (ok, msg) => {
  if (!ok) throw new Error(msg);
};
const bounds = (selector) =>
  document.querySelector(selector).getBoundingClientRect();
const inspect = () => {
  const header = bounds(".chat-header"),
    composer = bounds(".chat-input-form"),
    conversation = bounds(".conversation-scroller"),
    stage = bounds(".character-stage");
  check(
    conversation.height >= 99,
    "Conversation collapsed at compact size: " + conversation.height,
  );
  check(
    conversation.bottom <= composer.top + 1,
    "Conversation overlaps composer",
  );
  check(stage.bottom <= conversation.top + 1, "Card overlaps conversation");
  check(composer.bottom <= innerHeight + 1, "Composer clipped below window");
  check(header.height < 110, "Toolbar wraps and consumes conversation space");
  check(
    document.documentElement.scrollWidth <= innerWidth,
    "App overflows horizontally",
  );
  const panel = document.querySelector(".inline-slot-panel");
  if (panel) {
    const footer = panel.querySelector("footer");
    if (footer)
      check(
        footer.getBoundingClientRect().bottom <= stage.bottom + 1,
        "Panel footer clipped",
      );
  }
};
try {
  const preview = new URLSearchParams(location.search).get("preview");
  await render(preview ?? "chat");
  if (preview) {
    if (ids.includes(preview)) await act(async () => selection.set(preview));
    globalThis.layoutPreview = {
      slots,
      chat,
      experience,
      selection,
      render,
      presentation,
    };
  } else {
    await settle();
    inspect();
    const canvas = document.querySelector(".character-portrait canvas");
    const initialStarts = starts;
    const stageHeight = bounds(".character-stage").height;
    const initialChat = chat.getSnapshot();
    const retry = {
      messageId: crypto.randomUUID(),
      attemptId: crypto.randomUUID(),
    };
    await act(async () => {
      presentation.set({ offline: true, motion: "reduced" });
      chat.set({
        ...initialChat,
        visibleItems: [
          messages[0],
          {
            ...messages[1],
            incomplete: true,
            recovery: { kind: "retry", request: retry },
          },
        ],
      });
    });
    await settle();
    inspect();
    check(
      document.querySelector(".network-status").textContent === "Offline" &&
        canvas.isConnected,
      "Offline replaced the portrait or lost the status",
    );
    check(
      document.querySelector(".incomplete-reply") &&
        document.querySelector(".reply-recovery button"),
      "Missing failed reply recovery",
    );
    await act(async () => presentation.set({ offline: false, motion: "full" }));
    await act(async () => notificationsBlocked.set(true));
    await settle();
    inspect();
    check(
      document
        .querySelector(".banner-error[role=alert]")
        ?.textContent.includes("notification settings"),
      "A blocked notification was not reported",
    );
    const warning = document.querySelector(".banner-error");
    check(
      warning.scrollHeight <= warning.clientHeight,
      "The notification warning is cut off",
    );
    await act(async () =>
      document.querySelector(".banner-error .dismiss").click(),
    );
    check(
      !document.querySelector(".banner-error"),
      "The notification warning could not be dismissed",
    );
    await act(async () => stoppedExtension.set("Habit companion"));
    await settle();
    inspect();
    const stopped = document.querySelector(".banner-error[role=alert]");
    check(
      stopped?.textContent.includes("Habit companion keeps stopping") &&
        stopped.scrollHeight <= stopped.clientHeight,
      "A stopped extension was not reported, or its message is cut off",
    );
    await act(async () => stopped.querySelector(".dismiss").click());
    check(
      !document.querySelector(".banner-error"),
      "The stopped extension message could not be dismissed",
    );
    check(
      !requests.length &&
        !document.querySelector(".network-status").textContent,
      "Reconnect submitted a message or left a stale badge",
    );
    await act(async () =>
      document.querySelector(".reply-recovery button").click(),
    );
    check(
      requests.length === 1 &&
        requests[0] === retry &&
        document.activeElement.matches("textarea"),
      "Retry lost the original request or composer focus",
    );
    await act(async () =>
      chat.set({
        ...initialChat,
        visibleItems: [{ ...messages[0], recovery: { kind: "review" } }],
      }),
    );
    check(
      !document.querySelector(".reply-recovery button"),
      "Uncertain tool work offered a retry",
    );
    await act(async () => chat.set(initialChat));
    await act(async () =>
      activity.set({ label: "Searching the web", icon: "globe" }),
    );
    check(
      document.querySelector(".globe-land") &&
        document.querySelector(".tool-activity").textContent ===
          "Searching the web" &&
        bounds(".character-stage").height === stageHeight,
      "Search cue moved the portrait or lost its label",
    );
    await act(async () => {
      selection.set(ids[2]);
      activity.set({ label: "Making a move", icon: "game" });
    });
    await settle();
    check(
      bounds(".activity-icon").right < bounds(".slot-panel-heading").left &&
        canvas.isConnected,
      "Activity overlapped the card heading or remounted the portrait",
    );
    const game = slots[2].state;
    const state = game.getState();
    const cell = document.querySelector(".slot-panel-grid-cell span");
    await act(async () =>
      game.replaceState({
        ...state,
        panel: { ...state.panel, change: { revision: 1, ids: ["0"] } },
      }),
    );
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
      check(
        cell.getAnimations().length === 1 &&
          !document
            .querySelectorAll(".slot-panel-grid-cell span")[1]
            .getAnimations().length,
        "Grid edit did not isolate the changed cell",
      );
    }
    await act(async () => {
      activity.set(null);
      selection.set(null);
    });
    check(
      !document.querySelector(".activity-icon"),
      "Completed activity remained visible",
    );
    const setChat = async (patch) =>
      act(async () => chat.set({ ...chat.getSnapshot(), ...patch }));
    await setChat({ visibleItems: [] });
    check(
      bounds(".character-stage").height === stageHeight,
      "Empty chat resized the portrait",
    );
    await setChat({
      visibleItems: messages.slice(0, 1),
      isLoading: true,
      isStreaming: true,
    });
    const shortcut = document.querySelector(".suggestion-chips button");
    check(shortcut?.disabled, "Busy state removed or enabled the shortcuts");
    const viewportHeight = bounds(".conversation-scroller").height;
    await setChat({
      visibleItems: messages,
      isLoading: false,
      isStreaming: false,
    });
    check(
      shortcut.isConnected &&
        !shortcut.disabled &&
        bounds(".conversation-scroller").height === viewportHeight,
      "Finishing a reply moved the conversation",
    );
    await setChat({ settings: { theme: "default", variant: "robot" } });
    check(
      starts === initialStarts &&
        canvas.isConnected &&
        canvas.ariaLabel === "Pixel",
      "Character change restarted the chat session or lost the portrait",
    );
    await setChat({ settings: { theme: "default", variant: "human" } });
    const folder = document.querySelector(".extension-slot-folder");
    check(folder, "Cards folder missing from the compact dock");
    check(
      folder.getAttribute("aria-expanded") === "false",
      "Cards folder started expanded",
    );
    check(
      getComputedStyle(document.querySelector(".extension-slot-tray"))
        .visibility === "hidden",
      "Dock icons were visible while the folder was closed",
    );
    await act(async () =>
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: ",",
          code: "Comma",
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    check(
      document.querySelector("dialog[open]")?.getAttribute("aria-label") ===
        "Settings",
      "Ctrl+, did not open settings",
    );
    await act(async () =>
      document.querySelector('[aria-label="Close Settings"]').click(),
    );
    check(
      !document.querySelector("dialog[open]"),
      "Settings stayed open after close",
    );
    for (const slot of slots) {
      await act(async () => selection.set(slot.id));
      await settle();
      inspect();
      if (slot.id === "tasks.main") {
        const boxes = document.querySelectorAll(".slot-panel-checkbox");
        check(boxes.length === 12, "Missing task checkboxes");
        for (const box of boxes) {
          const label = box.nextElementSibling.firstElementChild;
          const line = parseFloat(getComputedStyle(label).lineHeight);
          const firstLine = label.getBoundingClientRect().top + line / 2;
          const rect = box.getBoundingClientRect();
          check(
            Math.abs(rect.top + rect.height / 2 - firstLine) <= 1,
            "Checkbox misaligned with the first line of " + label.textContent,
          );
        }
      }
      if (slot.id === "garden.main") {
        const surface = document.querySelector(".scene-surface");
        const resize = document.querySelector(".slot-panel-resize");

        const guide = surface.querySelector(".scene-help");
        const height = surface.clientHeight;
        check(
          surface.scrollHeight === height &&
            surface.scrollWidth === surface.clientWidth,
          "Garden needs scrolling",
        );
        check(
          !surface.querySelector("progress") &&
            surface.querySelector(".scene-counter").textContent === "2 flowers",
          "Incorrect flower count",
        );
        await act(async () =>
          surface.querySelector('button[aria-label^="Rose,"]').click(),
        );
        check(
          surface
            .querySelector(".scene-description")
            .textContent.includes("In full bloom"),
          "Cannot inspect flower",
        );
        await act(async () => resize.click());
        inspect();
        check(
          surface.isConnected &&
            surface.clientHeight > height &&
            canvas.isConnected,
          "Enlarge remounted or did not enlarge the garden",
        );
        await act(async () => guide.click());
        const tips = surface.querySelector(".scene-guide");
        check(
          tips.scrollHeight <= tips.clientHeight + 1 && !tips.hidden,
          "Cannot read the guide",
        );
        const escape = async () =>
          act(async () =>
            guide.dispatchEvent(
              new KeyboardEvent("keydown", {
                key: "Escape",
                bubbles: true,
                cancelable: true,
              }),
            ),
          );
        await escape();
        check(
          tips.hidden &&
            document.activeElement === guide &&
            surface.clientHeight > height,
          "Escape closed the wrong layer",
        );
        await escape();
        check(
          document.activeElement === resize && surface.clientHeight === height,
          "Restore size lost focus or changed height",
        );
        await act(async () =>
          surface.querySelector('button[aria-label^="Cosmos,"]').click(),
        );
        const plant = surface.querySelector(".scene-action");
        check(plant.textContent === "Grow next", "Missing planting choice");
        plant.focus();
        await act(async () => plant.click());
        check(
          document.activeElement === plant && plant.textContent === "Back",
          "Plant choice lost keyboard focus",
        );
        check(
          surface
            .querySelector(".scene-description")
            .textContent.includes("Next after Violet"),
          "Choice not saved",
        );
        await act(async () => surface.querySelector(".scene-action").click());
        const water = surface.querySelector(".scene-action");
        await act(async () => water.click());
        check(
          surface.querySelector(".scene-counter").textContent === "3 flowers" &&
            water.textContent === "Watered" &&
            water.getAttribute("aria-disabled") === "true",
          "Watering did not advance a flower",
        );
        if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
          check(
            surface.querySelector('[data-change-id="Violet"]').getAnimations()
              .length === 1 &&
              surface.querySelector('[data-change-id="Rose"]').getAnimations()
                .length === 0,
            "Growth animation targeted the wrong plant",
          );
        }
        check(
          surface
            .querySelector(".scene-description")
            .textContent.includes("Cosmos"),
          "Did not advance to next plant",
        );
      }
      if (slot.id === "habits.main") {
        const input = document.querySelector(".slot-entry input");
        const submit = async (name) => {
          input.focus();
          await act(async () => {
            Object.getOwnPropertyDescriptor(
              HTMLInputElement.prototype,
              "value",
            ).set.call(input, name);
            input.dispatchEvent(new Event("input", { bubbles: true }));
          });
          await act(async () => input.form.requestSubmit());
        };
        await submit("Walk");
        check(
          input.value === "Walk" &&
            document.querySelector(".slot-panel-body [role=alert]")
              ?.textContent === "Already added",
          "Lost failed entry",
        );
        const size = document.querySelector(".slot-panel-resize");
        await act(async () => size.click());
        check(
          input.isConnected && input.value === "Walk",
          "Resizing lost the entry",
        );
        inspect();
        await submit("Cycle");
        check(
          committedHabit === "Cycle" &&
            !input.value &&
            document.activeElement === input,
          "Entry retry or focus failed",
        );
      }
      const body = document.querySelector(".slot-panel-body");
      if (body)
        check(
          body.scrollWidth <= body.clientWidth + 1,
          "Horizontal overflow in " + slot.label,
        );
    }
    await act(async () => {
      chat.set({ ...chat.getSnapshot(), isLoading: true });
    });
    await settle();
    inspect();
    await act(async () =>
      chat.set({
        ...chat.getSnapshot(),
        error: "The connection could not be completed. ".repeat(12),
      }),
    );
    await settle();
    inspect();
    check(
      document.querySelector(".banner-error").clientHeight <= 96,
      "Long error consumes chat space",
    );
    await act(async () => chat.set({ ...chat.getSnapshot(), error: null }));
    const dock = document.querySelector(".extension-dock");
    const folderControl = document.querySelector(".extension-slot-folder");
    const visibleDockButtons = [
      folderControl,
      ...dock.querySelectorAll("button"),
    ].filter((button, index, buttons) => {
      if (!button || buttons.indexOf(button) !== index) return false;
      const style = getComputedStyle(button);
      const rect = button.getBoundingClientRect();
      return (
        style.visibility !== "hidden" &&
        style.pointerEvents !== "none" &&
        rect.width > 0 &&
        rect.height > 0
      );
    });
    check(visibleDockButtons.length >= 1, "Dock has no visible control");
    dock.scrollLeft = dock.scrollWidth;
    for (const control of [visibleDockButtons[0], visibleDockButtons.at(-1)]) {
      control.focus();
      const rect = control.getBoundingClientRect();
      check(
        rect.left >= dock.getBoundingClientRect().left &&
          rect.right <= dock.getBoundingClientRect().right + 1,
        "Toolbar control unreachable by keyboard",
      );
    }
    await act(async () => {
      selection.set(null);
      chat.set({
        ...chat.getSnapshot(),
        isLoading: false,
        visibleItems: [
          ...messages,
          {
            id: "app-layout-3",
            role: "assistant",
            content:
              "## A summary\n\n" +
              "Readable text. ".repeat(100) +
              "\n\n```typescript\nconst longLine = '" +
              "long".repeat(80) +
              "';\n```\n\n| Task | Status |\n|---|---|\n|Review|Ready|",
            sources: [
              {
                title: "A useful source with a long descriptive title",
                url: "https://example.com/reference",
                startIndex: 0,
                endIndex: 1,
              },
            ],
          },
        ],
      });
    });
    await settle();
    inspect();
    check(
      getComputedStyle(document.querySelector(".message-markdown"))
        .userSelect === "text",
      "Messages cannot be selected for copying",
    );
    const scroller = document.querySelector(".conversation-scroller");
    scroller.scrollTop = scroller.scrollHeight;
    scroller.dispatchEvent(new Event("scroll"));

    await act(async () => selection.set(ids[0]));
    await settle();
    check(
      scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 2,
      "Opening card loses latest reply",
    );
    document.getElementById("root").style.width = "340px";
    await settle();
    check(
      scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 2,
      "Narrower layout loses the latest reply",
    );
    document.getElementById("root").style.width = "100%";
    await settle();
    scroller.scrollTop = 0;
    scroller.dispatchEvent(new Event("scroll"));
    await act(async () => selection.set(null));
    await settle();
    check(
      scroller.scrollTop === 0,
      "Resizing steals position while reading history",
    );

    // Changing the provider in the middle of a message must not lose it.
    await act(async () =>
      root.render(
        React.createElement(App, {
          services: {
            app: { resolveInitialState: async () => "ready" },
            setup: {
              listProviders: async () => [
                {
                  id: "openai",
                  name: "OpenAI",
                  model: "Example",
                  keyPlaceholder: "sk-…",
                  configured: true,
                  selected: true,
                },
              ],
            },
            chat,
            experience,
            characterCommands: { react: noop, execute: noop },
            extensionSlots,
            draftMaterials,
            extensions,
            connections,
            scheduled: { list: async () => [], subscribe: unsub },
            reportError,
          },
        }),
      ),
    );
    await settle();
    const press = (label) =>
      act(async () =>
        [...document.querySelectorAll("button")]
          .find(
            (button) =>
              button.checkVisibility() &&
              (button.textContent.trim() === label ||
                button.ariaLabel === label),
          )
          .click(),
      );
    const typed = document.querySelector(".chat-textarea");
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      ).set.call(typed, "Half a thought");
      typed.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await press("Open settings");
    await act(async () =>
      document.querySelector('[data-settings-page="provider"]').click(),
    );
    await press("Change provider or key");
    await settle();
    check(
      document.body.textContent.includes("AI provider") &&
        !document.querySelector(".chat-textarea").checkVisibility(),
      "The provider screen did not replace the chat",
    );
    await press("Back to chat");
    await settle();
    const restored = document.querySelector(".chat-textarea");
    check(
      restored.checkVisibility() &&
        restored.value === "Half a thought" &&
        document.activeElement === restored &&
        !document.querySelector("dialog[open]"),
      "Changing the provider lost the message being written",
    );
    await act(async () => root.unmount());
    document.getElementById("result").textContent =
      "PASS: full compact chat, eleven resizable cards, garden planting and watering, busy toolbar, markdown, copy selection, scroll ownership, composer reachability and drafts kept during provider setup";
  }
} catch (error) {
  document.getElementById("result").textContent =
    `FAIL: ${error.stack ?? error}`;
}
