import React, { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createSlotState } from "@vokality/ragdoll-extensions/ui";
import type { ChatDraft } from "../shared/conversation.ts";
import { ChatInput } from "../src/components/chat-input.tsx";
import { composerFocusShortcutLabel } from "../src/platform.ts";
import {
  createFakeDraftMaterials,
  mustElement,
  mustQuery,
} from "./fixture-fakes.ts";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const root = createRoot(mustElement("root"));
const sent: ChatDraft[] = [];
const text = (content: string): ChatDraft => ({
  content,
  attachmentIds: [],
  references: [],
});
const materials = createFakeDraftMaterials();

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

try {
  await act(async () =>
    root.render(
      React.createElement(
        StrictMode,
        null,
        React.createElement(ChatInput, {
          activeSlot: {
            id: "sample",
            label: "Example",
            icon: "list",
            priority: 1,
            state: createSlotState(
              {
                visible: true,
                badge: null,
                panel: {
                  type: "list",
                  title: "Example",
                  draft: { label: "Try it", prompt: "Draft idea" },
                },
              },
              console.error,
            ),
          },
          materials,
          onSend: async (message) => {
            sent.push(message);
            return true;
          },
          onStop() {},
          isBusy: false,
          placeholder: "Message",
        }),
      ),
    ),
  );
  const input = mustQuery<HTMLTextAreaElement>("textarea");
  check(
    mustQuery(".input-hint").textContent?.includes(
      composerFocusShortcutLabel(),
    ),
    "Composer hint must use the host modifier key",
  );
  await act(async () => mustQuery<HTMLButtonElement>(".card-draft").click());
  check(
    sent.length === 0 &&
      input.value === "Draft idea" &&
      document.activeElement === input &&
      !document.querySelector(".card-draft"),
    "Card shortcut should focus an editable draft without sending or allowing replacement",
  );
  const setValue = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    "value",
  )?.set;
  if (!setValue) throw new Error("Missing textarea value setter");
  await act(async () => {
    setValue.call(input, "こんにちは");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const composing = new KeyboardEvent("keydown", {
    key: "Enter",
    isComposing: true,
    bubbles: true,
    cancelable: true,
  });
  await act(async () => input.dispatchEvent(composing));
  check(sent.length === 0, "Composition confirmation must not send a message");
  check(
    !composing.defaultPrevented,
    "Composition confirmation must reach the input method",
  );
  check(
    input.value === "こんにちは",
    "Composed draft must remain in the input",
  );
  const multiline = new KeyboardEvent("keydown", {
    key: "Enter",
    shiftKey: true,
    bubbles: true,
    cancelable: true,
  });
  await act(async () => input.dispatchEvent(multiline));
  check(
    sent.length === 0 && !multiline.defaultPrevented,
    "Shift+Enter must remain available for a newline",
  );
  const submit = new KeyboardEvent("keydown", {
    key: "Enter",
    bubbles: true,
    cancelable: true,
  });
  await act(async () => input.dispatchEvent(submit));
  check(
    sent.length === 1 &&
      JSON.stringify(sent[0]) === JSON.stringify(text("こんにちは")),
    "Normal Enter must send the completed draft once",
  );
  check(
    input.value === "" && submit.defaultPrevented,
    "Submission must clear the draft and prevent a newline",
  );
  const renderBusy = async (isBusy: boolean) =>
    act(async () =>
      root.render(
        React.createElement(
          StrictMode,
          null,
          React.createElement(ChatInput, {
            materials,
            onSend: async () => true,
            onStop: () => {},
            isBusy,
            placeholder: "Message",
          }),
        ),
      ),
    );
  await renderBusy(true);
  const cardAnswer = mustElement<HTMLInputElement>("card-answer");
  await act(async () => {
    cardAnswer.focus();
  });
  await renderBusy(false);
  check(
    document.activeElement === cardAnswer,
    "Finishing a response steals focus from a card control",
  );
  await renderBusy(true);
  const stop = mustQuery<HTMLButtonElement>('[aria-label="Stop generating"]');
  await act(async () => {
    stop.focus();
    stop.click();
  });
  await renderBusy(false);
  check(
    document.activeElement === mustQuery<HTMLTextAreaElement>("textarea"),
    "Stopping a response loses composer focus",
  );
  await act(async () => root.unmount());
  mustElement("result").textContent =
    "PASS: IME confirmation, Shift+Enter, normal Enter, draft preservation, and focus ownership";
} catch (error) {
  mustElement("result").textContent =
    `FAIL: ${error instanceof Error ? error.message : String(error)}`;
  console.error(error);
}
