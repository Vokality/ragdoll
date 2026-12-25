import React, { act } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import type { ConfigSchema } from "@vokality/ragdoll-extensions/slots";
import type {
  ChatMessageDto,
  ConversationItem,
} from "../shared/conversation.ts";
import type { ConversationInputItem } from "../shared/tool-input.ts";
import { ConversationBubbles } from "../src/components/conversation-bubbles.tsx";
import "../src/styles/global.css";
import {
  createFakeConversationBubblesProps,
  mustElement,
  mustQuery,
} from "./fixture-fakes.ts";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const check = (value: unknown, message: string): void => {
  if (!value) throw new Error(message);
};

const settle = async (): Promise<void> => {
  await new Promise<number>((resolve) => {
    requestAnimationFrame(resolve);
  });
  await new Promise<number>((resolve) => {
    requestAnimationFrame(resolve);
  });
};

const root = createRoot(mustElement("root"));
const bubbleProps = createFakeConversationBubblesProps();
const messages: ChatMessageDto[] = Array.from({ length: 30 }, (_, i) => ({
  id: `message-${i}`,
  role: "user",
  content: `Message ${i}: a conversation long enough to scroll.`,
}));

try {
  await act(async () =>
    root.render(
      React.createElement(ConversationBubbles, {
        ...bubbleProps,
        items: messages,
        isStreaming: false,
      }),
    ),
  );
  await act(settle);
  const scroller = mustQuery<HTMLElement>(".conversation-scroller");
  check(scroller.scrollHeight > scroller.clientHeight, "Fixture must overflow");
  check(
    !scroller.classList.contains("is-scrolling"),
    "Restoring chat reveals the scrollbar",
  );
  const retainedBubble = scroller.querySelectorAll<HTMLElement>(".bubble")[1];
  if (!retainedBubble) throw new Error("Missing second message bubble");
  await act(async () =>
    root.render(
      React.createElement(ConversationBubbles, {
        ...bubbleProps,
        items: messages.slice(1),
        isStreaming: false,
      }),
    ),
  );
  check(
    scroller.querySelector(".bubble") === retainedBubble,
    "Trimming history remounted or reused the wrong message bubble",
  );
  const followed: ConversationItem[] = [
    ...messages,
    { id: "new-message", role: "user", content: "New message" },
  ];
  await act(async () =>
    root.render(
      React.createElement(ConversationBubbles, {
        ...bubbleProps,
        items: followed,
        isStreaming: false,
      }),
    ),
  );
  await act(settle);
  check(
    !scroller.classList.contains("is-scrolling"),
    "Following a new message reveals the scrollbar",
  );
  const atBottom = () =>
    Math.abs(
      scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop,
    ) < 1;
  // A note gets its full height after the chat has scrolled to it, but before
  // the browser reports that scroll.
  // Leaving the animation frame makes the browser report the scroll first.
  await act(async () => {
    await new Promise<void>((resolve) => {
      setTimeout(resolve);
    });
    flushSync(() =>
      root.render(
        React.createElement(ConversationBubbles, {
          ...bubbleProps,
          items: [...followed, { id: "note", role: "user", content: "A note" }],
          isStreaming: false,
        }),
      ),
    );
    const newestBubble = [
      ...scroller.querySelectorAll<HTMLElement>(".bubble"),
    ].at(-1);
    if (!newestBubble) throw new Error("Missing newest bubble");
    newestBubble.style.minHeight = "400px";
    await settle();
  });
  check(
    atBottom() && !document.querySelector('[aria-label="Jump to latest"]'),
    "The chat stopped following when its newest item grew",
  );
  await act(async () => {
    scroller.dispatchEvent(
      new WheelEvent("wheel", { deltaY: -100, bubbles: true }),
    );
    scroller.scrollTop = 0;
    scroller.dispatchEvent(new Event("scroll"));
  });
  check(
    scroller.classList.contains("is-scrolling"),
    "User scrolling does not reveal the scrollbar",
  );
  // A card above the reader loads. What they read stays where it is.
  await Promise.all(document.getAnimations().map(({ finished }) => finished));
  scroller.scrollTop = 400;
  await act(settle);
  const allBubbles = scroller.querySelectorAll<HTMLElement>(".bubble");
  const reading = allBubbles[15];
  const aboveBubble = allBubbles[1];
  if (!reading || !aboveBubble) {
    throw new Error("Missing bubbles for scroll anchoring check");
  }
  const place = reading.getBoundingClientRect().top;
  aboveBubble.style.minHeight = "300px";
  await act(settle);
  check(
    Math.abs(reading.getBoundingClientRect().top - place) < 1,
    "A card above moved what the reader was reading",
  );
  aboveBubble.style.minHeight = "";
  const idleDeadline = performance.now() + 3000;
  while (
    scroller.classList.contains("is-scrolling") &&
    performance.now() < idleDeadline
  ) {
    await act(async () => {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 50);
      });
    });
  }
  check(
    !scroller.classList.contains("is-scrolling"),
    "Idle scrollbar did not disappear",
  );
  await act(async () => {
    scroller.dispatchEvent(
      new KeyboardEvent("keydown", { key: "PageDown", bubbles: true }),
    );
    scroller.scrollTop = 100;
    scroller.dispatchEvent(new Event("scroll"));
  });
  check(
    scroller.classList.contains("is-scrolling"),
    "Keyboard scrolling does not reveal the scrollbar",
  );
  const latest = document.querySelector<HTMLButtonElement>(
    '[aria-label="Jump to latest"]',
  );
  if (!latest) throw new Error("No way back to the latest reply");
  await act(async () => {
    latest.click();
  });
  check(
    !latest.isConnected && document.activeElement === scroller,
    "Jump did not return focus to the conversation",
  );
  check(
    Math.abs(
      scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop,
    ) < 1,
    "Jump missed the latest reply",
  );
  // A question longer than the view opens at its first line.
  const fields: ConfigSchema = Object.fromEntries(
    ["Date", "Time", "Repeat", "Place", "Reason", "Contact"].map((label) => [
      label,
      { type: "string" as const, label, description: label },
    ]),
  );
  const question: ConversationInputItem = {
    id: "question",
    kind: "input",
    executionId: "run",
    index: 0,
    request: {
      kind: "form",
      message: "When should I remind you?",
      fields,
    },
  };
  const ask = (items: ConversationItem[], isStreaming = false) =>
    act(async () =>
      root.render(
        React.createElement(ConversationBubbles, {
          ...bubbleProps,
          items,
          isStreaming,
        }),
      ),
    );
  scroller.style.maxHeight = "260px";
  await act(settle);
  await ask([...followed, question]);
  await act(settle);
  const form = mustQuery<HTMLElement>("[data-open-question]", scroller);
  const fromTop = () =>
    form.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  check(
    form.offsetHeight > scroller.clientHeight,
    "The question must be longer than the view",
  );
  check(
    fromTop() >= 0 && fromTop() < 40,
    `A long question opened ${fromTop()} px from its first line`,
  );
  check(
    document.querySelector('[aria-label="Jump to latest"]'),
    "Nothing leads to the rest of a long question",
  );
  // Its height settles later, also after a click in one of its fields. The
  // first line stays where it is.
  await act(async () => {
    form.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    form.style.paddingBottom = "60px";
    await settle();
  });
  check(fromTop() >= 0 && fromTop() < 40, "A growing question lost its place");
  // Once the reader is at the buttons, an error below them stays in view.
  await act(async () => {
    scroller.dispatchEvent(
      new WheelEvent("wheel", { deltaY: 900, bubbles: true }),
    );
    scroller.scrollTop = scroller.scrollHeight;
    await settle();
  });
  form.style.paddingBottom = "120px";
  await act(settle);
  check(atBottom(), "The chat jumped away from the question's buttons");
  await ask([...followed, question], true);
  await ask([...followed, question]);
  await act(settle);
  check(atBottom(), "The end of a reply moved the reader back to the question");
  await ask([
    ...followed,
    { ...question, response: { action: "decline" } },
    { id: "after", role: "assistant", content: "No problem." },
  ]);
  await act(settle);
  check(atBottom(), "The chat did not follow the reply to an answer");
  await act(async () => root.unmount());
  mustElement("result").textContent =
    "PASS: automatic scrolling stays hidden, user scrolling reveals, idle hides, keyboard scrolling, long questions open at their first line and timer cleanup";
} catch (error) {
  mustElement("result").textContent =
    `FAIL: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`;
}
