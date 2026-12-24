import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { createSlotState } from "@vokality/ragdoll-extensions/slots";
import {
  InlineSlotPanel,
  RenderBoundary,
} from "@vokality/ragdoll-extensions/ui";
import { ConversationBubbles } from "../src/components/conversation-bubbles.tsx";
import { ErrorScreen } from "../src/components/error-screen.tsx";
import "../src/styles/global.css";
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const check = (ok, message) => {
  if (!ok) throw new Error(message);
};
const root = createRoot(document.getElementById("root"), {
  // Each failure below is expected and checked on screen.
  onCaughtError: () => {},
});
const show = (element) => act(async () => root.render(element));
const text = () => document.getElementById("root").textContent;
const announced = () => document.querySelector(".sr-only[role=status]");
try {
  // A panel that cannot be drawn keeps its close button, and the next state
  // from its extension replaces it.
  const panel = (items) => ({
    badge: null,
    visible: true,
    panel: { type: "list", title: "Groceries", items },
  });
  const state = createSlotState(panel([null]), (error) => {
    throw error;
  });
  let closed = 0;
  await show(
    React.createElement(InlineSlotPanel, {
      slot: { id: "list", label: "List", icon: "list", priority: 1, state },
      onClose: () => closed++,
    }),
  );
  check(
    text().includes("Groceries") && text().includes("couldn’t be shown"),
    "A broken panel did not say what happened",
  );
  await act(async () => document.querySelector(".slot-panel-close").click());
  check(closed === 1, "A broken panel could not be closed");
  await act(async () =>
    state.replaceState(panel([{ id: "oats", label: "Buy oats" }])),
  );
  check(
    text().includes("Buy oats") && !text().includes("couldn’t be shown"),
    "A repaired panel stayed broken",
  );

  // One message that cannot be drawn leaves the rest of the conversation.
  const user = { id: "u1", role: "user", content: "Show my groceries" };
  const bubbles = (items, isStreaming = false) =>
    show(
      React.createElement(ConversationBubbles, {
        items,
        isStreaming,
        isReady: true,
        loadPreview: async () => null,
      }),
    );
  await bubbles([
    user,
    { id: "bad", role: "assistant", content: null },
    { id: "good", role: "assistant", content: "Still here" },
  ]);
  check(
    text().includes("Show my groceries") &&
      text().includes("This part of the conversation couldn’t be shown") &&
      text().includes("Still here"),
    "A broken message took the conversation with it",
  );

  // A screen reader hears a reply once, when it is complete.
  const reply = (content) => ({ id: "a1", role: "assistant", content });
  await show(null);
  await bubbles([user], true);
  await bubbles([user, reply("You need ")], true);
  await bubbles([user, reply("You need [oats](https://example.com)")], true);
  check(
    document.querySelector("[role=log]").ariaLive === "off" &&
      announced().textContent === "",
    "A reply was announced while it was still arriving",
  );
  await bubbles([user, reply("You need [oats](https://example.com).")]);
  check(
    announced().textContent.trim() === "You need oats." &&
      !announced().querySelector("a"),
    `Unexpected announcement: ${announced().textContent}`,
  );

  // The same words from the next turn are new to the listener.
  const spoken = announced().firstElementChild;
  const next = [user, reply("Done."), { ...user, id: "u2" }];
  await bubbles([...next, { ...reply("Done."), id: "a2" }]);
  check(
    announced().textContent.trim() === "Done." &&
      announced().firstElementChild !== spoken,
    "A reply with the same words as the last one was not announced",
  );

  // A timer ends while the user sends a message. Both are worth hearing.
  const timer = { id: "timer", role: "assistant", content: "Timer done" };
  const more = [...next, { ...reply("Done."), id: "a2" }, timer];
  await bubbles([...more, { ...user, id: "u3" }], true);
  await bubbles([
    ...more,
    { ...user, id: "u3" },
    { ...reply("Sure."), id: "a4" },
  ]);
  check(
    ["Timer done", "Sure."].every((words) =>
      announced().textContent.includes(words),
    ),
    `A message before the user's own was skipped: ${announced().textContent}`,
  );

  // Clearing the chat keeps the announcer, so Lumen can speak first.
  const region = announced();
  await bubbles([]);
  check(region.textContent === "", "A cleared reply can still be read");
  await bubbles([{ ...reply("Good morning"), id: "a3" }]);
  check(
    announced() === region && region.textContent.trim() === "Good morning",
    "A first message from Lumen was not announced",
  );

  // Anything else falls back to a screen with a way out.
  let reloads = 0;
  const Broken = () => {
    throw new Error("Broken");
  };
  await show(
    React.createElement(
      RenderBoundary,
      {
        fallback: React.createElement(ErrorScreen, {
          title: "Lumen can’t show this window",
          message: "Your conversation is saved. Reload to continue.",
          actionLabel: "Reload",
          onAction: () => reloads++,
        }),
      },
      React.createElement(Broken),
    ),
  );
  await act(async () => document.querySelector("[role=alert] button").click());
  check(reloads === 1, "The error screen offered no way to continue");
  document.getElementById("result").textContent =
    "PASS: failures stay inside one card or message, recover with new content, and replies are announced once";
} catch (error) {
  document.getElementById("result").textContent = `FAIL: ${error.stack}`;
} finally {
  await act(async () => root.unmount());
}
