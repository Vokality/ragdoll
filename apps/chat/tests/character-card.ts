import React, { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import type { CharacterController } from "@vokality/ragdoll";
import {
  ControlledSlotBar,
  createSlotState,
  useActiveSlot,
  type ExtensionUISlot,
  type ItemStatus,
} from "@vokality/ragdoll-extensions/ui";
import { CharacterView } from "../src/components/character-view.tsx";
import {
  createFakeConversationBubblesProps,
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

let actions = 0;
const reportError = (error: unknown) => {
  throw error;
};
let controller: CharacterController | undefined;
const ready = (character: CharacterController) => {
  controller = character;
};
const state = createSlotState(
  {
    visible: true,
    badge: null,
    panel: {
      type: "list",
      title: "Tasks",
      items: [
        {
          id: "one",
          label: "Example task",
          onClick: () => {
            actions++;
          },
        },
      ],
    },
  },
  reportError,
);
const listPanel = state.getState().panel;
const slots: ExtensionUISlot[] = [
  { id: "tasks", label: "Tasks", icon: "checklist", priority: 0, state },
];
const conversation = createFakeConversationBubblesProps({
  items: [
    {
      id: "character-card-1",
      role: "assistant",
      content: "Your conversation stays here.",
    },
  ],
  isStreaming: false,
});

function Sample({ height }: { height: number }) {
  const [id, setId, slot] = useActiveSlot(slots);
  return React.createElement(
    "main",
    {
      style: {
        height,
        width: "100%",
        display: "flex",
        flexDirection: "column",
      },
    },
    React.createElement(
      "header",
      { style: { padding: 16, flexShrink: 0 } },
      React.createElement(ControlledSlotBar, {
        slots,
        activeSlotId: id,
        onSlotClick: setId,
      }),
    ),
    React.createElement(CharacterView, {
      watchActivity: () => () => {},
      activeSlot: slot,
      onClosePanel: () => setId(null),
      conversation,
      themeId: "default",
      variantId: "human",
      onControllerReady: ready,
      onEventSubscriberError: reportError,
    }),
    React.createElement("textarea", {
      id: "composer",
      "aria-label": "Message",
      style: { height: 64, flexShrink: 0, margin: 16 },
    }),
  );
}

const rootElement = mustElement("root");
const root = createRoot(rootElement);
const settle = async () => {
  // Flush layout before collecting transitions; software rendering in CI
  // can start them later than a fixed wall-clock delay assumes.
  const stage = mustQuery(".character-stage");
  stage.getBoundingClientRect();
  await new Promise<number>((resolve) => requestAnimationFrame(resolve));
  await Promise.all(
    stage
      .getAnimations({ subtree: true })
      .filter(
        (animation) =>
          animation.effect?.getComputedTiming().iterations !== Infinity,
      )
      .map((animation) => animation.finished),
  );
};

try {
  for (const height of [800, 600]) {
    await act(async () => state.setState({ panel: listPanel }));
    rootElement.style.width = height === 800 ? "480px" : "400px";
    await act(async () =>
      root.render(
        React.createElement(
          StrictMode,
          null,
          React.createElement(Sample, { height }),
        ),
      ),
    );
    const canvas = document.querySelector<HTMLCanvasElement>("canvas");
    check(canvas, "Character did not render");
    await settle();
    check(controller, "Character controller did not initialize");
    const activeController = controller;
    const greet = mustQuery<HTMLButtonElement>(
      'button[aria-label="Say hi to Lumen"]',
    );
    for (const gesture of ["wink", "nod"] as const) {
      await act(async () => greet.click());
      check(
        activeController.getState().action === gesture,
        "Character greeting missed " + gesture,
      );
    }
    const large = canvas.getBoundingClientRect().width;
    await act(async () =>
      mustQuery<HTMLButtonElement>('button[aria-label="Tasks"]').click(),
    );
    await settle();
    check(!greet.isConnected, "Greeting still intercepts card interactions");
    let card = document.querySelector<HTMLElement>(".inline-slot-panel");
    check(
      card && !document.querySelector("dialog[open]"),
      "Card opened a modal sheet",
    );
    check(
      document.querySelector("canvas") === canvas,
      "Opening reloaded the character",
    );
    const miniature = canvas.getBoundingClientRect();
    let bounds = card.getBoundingClientRect();
    check(
      miniature.width < large / 2 &&
        miniature.left < bounds.left + 85 &&
        miniature.top < bounds.top + 30,
      `Character did not move into card corner: ${JSON.stringify({ large, miniature: miniature.toJSON(), card: bounds.toJSON() })}`,
    );
    const composer = mustElement<HTMLTextAreaElement>("composer");
    composer.focus();
    check(document.activeElement === composer, "Card made chat inert");
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    check(
      !document.querySelector(".inline-slot-panel"),
      "Escape did not close the card from the composer",
    );
    await act(async () =>
      mustQuery<HTMLButtonElement>('button[aria-label="Tasks"]').click(),
    );
    await settle();
    card = document.querySelector<HTMLElement>(".inline-slot-panel");
    check(card, "Card did not reopen after Escape");
    bounds = card.getBoundingClientRect();
    const conversationLog = mustQuery<HTMLElement>('[role="log"]');
    check(
      conversationLog.clientHeight > 60 &&
        conversationLog.getBoundingClientRect().bottom <=
          composer.getBoundingClientRect().top,
      "Chat was covered by card",
    );
    const exampleTask = [
      ...card.querySelectorAll<HTMLButtonElement>("button"),
    ].find((b) => b.textContent?.includes("Example task"));
    check(exampleTask, "Example task button missing");
    await act(async () => exampleTask.click());
    check(actions === (height === 800 ? 1 : 2), "Card action did not execute");
    await act(async () =>
      state.setState({
        panel: {
          type: "grid",
          title: "Game",
          status: { label: "Your turn" },
          columns: 3,
          emptyMessage: "Start a game to play",
          cells: Array.from({ length: 9 }, (_, i) => ({
            id: String(i),
            label: "",
            disabled: true,
          })),
          actions: [{ id: "new", label: "New game", onClick: () => {} }],
        },
      }),
    );
    check(
      !card.querySelector(".slot-panel-grid-cell"),
      "Idle grid rendered empty cells",
    );
    check(
      !!card.querySelector(".slot-panel-grid-empty") &&
        card.textContent?.includes("Start a game to play"),
      "Idle grid hid the empty-state copy",
    );
    await act(async () =>
      state.setState({
        panel: {
          type: "grid",
          title: "Game",
          status: { label: "Your turn" },
          columns: 3,
          cells: Array.from({ length: 9 }, (_, i) => ({
            id: String(i),
            label: "X",
            onClick: () => {},
          })),
          actions: [{ id: "new", label: "New game", onClick: () => {} }],
        },
      }),
    );
    const gridBody = mustQuery<HTMLElement>(".slot-panel-grid-content");
    const cells = [
      ...gridBody.querySelectorAll<HTMLElement>(".slot-panel-grid-cell"),
    ];
    check(
      cells.length === 9 &&
        cells.every((cell) => cell.getBoundingClientRect().width >= 28),
      "Grid cells collapsed inside the card",
    );
    const viewport = mustQuery(
      ".slot-panel-grid-viewport",
      gridBody,
    ).getBoundingClientRect();
    for (const cell of cells) {
      const rect = cell.getBoundingClientRect();
      check(
        rect.top >= viewport.top - 1 && rect.bottom <= viewport.bottom + 1,
        `Grid clipped a row. ${height} ${viewport.top} ${viewport.bottom} cell ${rect.top} ${rect.bottom}, height ${gridBody.clientHeight}`,
      );
      check(
        cell.contains(
          document.elementFromPoint(
            rect.x + rect.width / 2,
            rect.y + rect.height / 2,
          ),
        ),
        "Cell cannot receive a click",
      );
    }
    const firstCell = cells[0];
    const fourthCell = cells[3];
    check(
      firstCell &&
        fourthCell &&
        fourthCell.getBoundingClientRect().top >
          firstCell.getBoundingClientRect().bottom,
      "Grid rows overlap",
    );
    const gridBottom = Math.max(
      ...cells.map((cell) => cell.getBoundingClientRect().bottom),
    );
    const footer = [
      ...card.querySelectorAll<HTMLButtonElement>("footer button"),
    ].find((button) => button.textContent === "New game");
    check(footer, "New game button missing");
    check(
      gridBottom <= footer.getBoundingClientRect().top,
      "Grid overlaps its actions",
    );
    activeController.clearAction();
    activeController.setMood("neutral", 0);
    const currentGridPanel = state.getState().panel;
    check(currentGridPanel.type === "grid", "Expected grid panel");
    await act(async () =>
      state.setPanel({
        ...currentGridPanel,
        retainGridOnResult: true,
        result: { status: "success", title: "You win!" },
      }),
    );
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
      check(
        activeController.getState().action === "nod",
        "A new successful card outcome should earn a nod",
      );
    check(
      document.querySelectorAll(".slot-panel-grid-cell").length === 9,
      "Missing final board",
    );
    gridBody.scrollTop = gridBody.scrollHeight;
    check(
      footer.getBoundingClientRect().bottom <= bounds.bottom + 1,
      "Grid actions are clipped",
    );
    const phase = (tone: ItemStatus, label: string) =>
      act(async () =>
        state.setPanel({
          type: "list",
          title: "Focus Timer",
          status: { tone, label },
          items: [],
        }),
      );
    activeController.clearAction();
    await phase("active", "Focus time");
    await phase("success", "Break time");
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
      check(
        activeController.getState().action === "nod",
        "Missed focus completion",
      );
    activeController.clearAction();
    await phase("success", "Break time");
    check(
      activeController.getState().action !== "nod",
      "Repeated nod on timer tick",
    );
    await act(async () =>
      state.setState({
        panel: {
          type: "list",
          title: "Tasks",
          items: Array.from({ length: 30 }, (_, i) => ({
            id: String(i),
            label: `Task ${i}`,
          })),
          actions: [{ id: "add", label: "Add task", onClick: () => {} }],
        },
      }),
    );
    const listBody = mustQuery<HTMLElement>(".slot-panel-body", card);
    const listFooter = mustQuery<HTMLElement>("footer", card);
    const footerTop = listFooter.getBoundingClientRect().top;
    listBody.scrollTop = listBody.scrollHeight;
    check(
      listBody.scrollTop > 0 &&
        listFooter.getBoundingClientRect().top === footerTop,
      "List scrolling moves the footer",
    );
    check(
      listBody.getBoundingClientRect().bottom <= footerTop,
      "List overlaps controls",
    );
    await act(async () =>
      state.setState({
        panel: {
          type: "cards",
          title: "Flash Cards",
          progress: { current: 1, total: 8, label: "Review" },
          card: {
            id: "c",
            attemptId: "one",
            front: "A long study prompt. ".repeat(60),
            back: "Answer",
            face: "front",
          },
          answerInput: { id: "one" },
          onSubmitAnswer: () => {},
          actions: [{ id: "end", label: "End", onClick: () => {} }],
        },
      }),
    );
    const answer = mustQuery<HTMLInputElement>(
      'input[aria-label="Answer"]',
      card,
    );
    const cardsFooter = mustQuery<HTMLElement>("footer", card);
    check(
      cardsFooter.contains(answer),
      "Answer field is not in the controls region",
    );
    check(
      cardsFooter.getBoundingClientRect().bottom <= bounds.bottom + 1,
      "Study controls leave the card",
    );
    const prompt = mustQuery<HTMLElement>(".slot-panel-flip-front", card);
    prompt.scrollTop = prompt.scrollHeight;
    check(prompt.scrollTop > 0, "Long study prompt cannot scroll");
    check(
      mustQuery('[role="progressbar"]', card).closest("header"),
      "Study progress is outside header",
    );
    await act(async () =>
      state.setState({
        panel: {
          type: "cards",
          title: "Flash Cards",
          progress: { current: 1, total: 8, label: "Review" },
          card: {
            id: "c",
            attemptId: "one",
            front: "Good morning",
            back: "Bom dia",
            face: "back",
          },
          result: { title: "Not quite", status: "error" },
          actions: [{ id: "again", label: "Again", onClick: () => {} }],
        },
      }),
    );
    check(
      mustQuery<HTMLElement>('.slot-panel-flip-face[aria-hidden="false"]', card)
        .innerText === "Good morning\n\nBom dia",
      "Revealed card doesn't show the question with its answer",
    );
    await act(async () =>
      state.setState({
        panel: {
          type: "document",
          title: "Weekend plan",
          body: "A long note body. ".repeat(80),
          actions: [{ id: "back", label: "All notes", onClick: () => {} }],
        },
      }),
    );
    const noteBody = mustQuery<HTMLElement>(
      ".slot-panel-document-content",
      card,
    );
    const noteFooter = [
      ...card.querySelectorAll<HTMLButtonElement>("footer button"),
    ].find((button) => button.textContent === "All notes");
    check(noteFooter, "All notes button missing");
    noteBody.scrollTop = noteBody.scrollHeight;
    check(noteBody.scrollTop > 0, "Long note cannot scroll");
    check(
      noteBody.getBoundingClientRect().bottom <=
        noteFooter.getBoundingClientRect().top,
      "Note overlaps its actions",
    );
    check(
      noteFooter.getBoundingClientRect().bottom <= bounds.bottom + 1,
      "Note actions are clipped",
    );
    await act(async () =>
      mustQuery<HTMLButtonElement>('button[aria-label="Close"]', card).click(),
    );
    await settle();
    check(
      document.querySelector("canvas") === canvas &&
        canvas.getBoundingClientRect().width > large * 0.95,
      "Closing reloaded or failed to restore character",
    );
  }
  await act(async () => root.unmount());
  mustElement("result").textContent =
    "PASS: in-place card, persistent miniature, working controls, visible interactive chat, and restoration at 480×800 / 400×600";
} catch (error) {
  mustElement("result").textContent =
    `FAIL: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`;
}
