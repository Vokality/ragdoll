import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { createSlotState } from "@vokality/ragdoll-extensions/slots";
import {
  InlineSlotPanel,
  SlotPanelBase,
  type CardsPanelFront,
  type CardsPanelRevealed,
  type GridPanelConfig,
  type PanelConfig,
  type SlotState,
} from "@vokality/ragdoll-extensions/ui";
import { mustElement, mustQuery } from "./fixture-fakes.ts";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

const inputValueSetter = Object.getOwnPropertyDescriptor(
  HTMLInputElement.prototype,
  "value",
)?.set;
function setInputValue(input: HTMLInputElement, value: string): void {
  if (!inputValueSetter) {
    throw new Error("Missing HTMLInputElement value setter");
  }
  inputValueSetter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

const root = createRoot(mustElement("root"));
const errors: unknown[] = [];
const unhandled = (event: PromiseRejectionEvent) => {
  errors.push(event.reason);
  event.preventDefault();
};
window.addEventListener("unhandledrejection", unhandled);

const render = (panel: PanelConfig) =>
  act(async () =>
    root.render(
      React.createElement(SlotPanelBase, {
        isOpen: true,
        onClose: () => {},
        panel,
      }),
    ),
  );

try {
  let calls = 0;
  const pending = Promise.withResolvers<void>();
  await render({
    type: "list",
    title: "Tasks",
    items: [],
    actions: [
      {
        id: "run",
        label: "Run",
        onClick: () => {
          calls++;
          return calls === 1 ? pending.promise : Promise.resolve();
        },
      },
    ],
  });
  const button = mustQuery<HTMLButtonElement>(".slot-panel-action");
  await act(async () => {
    button.focus();
    button.click();
    button.click();
  });
  check(calls === 1, "Duplicate action ran");
  check(
    document.activeElement === button &&
      button.ariaBusy === "true" &&
      button.ariaDisabled === "true",
    "Pending control lost focus or appeared available",
  );
  await act(async () => {
    pending.reject(new Error("Action failed"));
  });
  check(
    mustQuery('[role="alert"]').textContent === "Action failed",
    "Action failure was not shown",
  );
  await act(async () => button.click());
  check(
    calls === 2 &&
      !button.disabled &&
      !button.ariaBusy &&
      document.activeElement === button,
    "Retry did not preserve focus and clear the pending state",
  );
  const fail = async () => {
    throw new Error("Control failed");
  };
  await render({
    type: "list",
    title: "List",
    sections: [
      {
        id: "section",
        title: "Section",
        items: [
          {
            id: "item",
            label: "Item",
            checkable: true,
            checked: false,
            onClick: fail,
            onToggle: fail,
          },
        ],
        actions: [
          {
            id: "section-action",
            label: "Section action",
            onClick: fail,
          },
        ],
      },
    ],
  });
  for (const selector of [
    ".slot-panel-checkbox",
    ".slot-panel-item-clickable",
    ".slot-panel-section-action",
  ]) {
    const control = document.querySelector<HTMLButtonElement>(selector);
    if (!control || control.tagName !== "BUTTON") {
      throw new Error("Control is not keyboard accessible");
    }
    await act(async () => control.click());
    check(
      [...document.querySelectorAll('[role="alert"]')].some(
        (node) => node.textContent === "Control failed",
      ),
      "Control error was not shown",
    );
    check(!control.disabled, "Control stayed disabled after failure");
  }
  // Focus stays on a row or checkbox while its action runs.
  const slow = Promise.withResolvers<void>();
  let runs = 0;
  const wait = () => {
    runs++;
    return slow.promise;
  };
  await render({
    type: "list",
    title: "Slow",
    items: [
      {
        id: "slow",
        label: "Slow",
        checkable: true,
        onClick: wait,
        onToggle: wait,
      },
    ],
    entry: { id: "new", label: "Add", placeholder: "New item", maxLength: 40 },
    onSubmit: wait,
  });
  for (const selector of [
    ".slot-panel-checkbox",
    ".slot-panel-item-clickable",
  ]) {
    const control = mustQuery<HTMLButtonElement>(selector);
    runs = 0;
    await act(async () => {
      control.focus();
      control.click();
    });
    await act(async () => control.click());
    check(
      runs <= 1 &&
        document.activeElement === control &&
        control.ariaBusy === "true",
      "A pending row lost focus or ran twice",
    );
  }
  // Saving an entry must not pull focus back from where the user went next.
  const entry = mustQuery<HTMLInputElement>(".slot-entry input");
  await act(async () => {
    entry.focus();
    setInputValue(entry, "Oats");
  });
  const entryForm = entry.form;
  if (!entryForm) throw new Error("Entry input is missing its form");
  await act(async () => entryForm.requestSubmit());
  const elsewhere = mustQuery<HTMLElement>(".slot-panel-close");
  await act(async () => {
    elsewhere.focus();
    slow.resolve();
  });
  check(
    entry.value === "" && document.activeElement === elsewhere,
    "Saving an entry took focus back",
  );
  await render({
    type: "grid",
    title: "Grid",
    columns: 1,
    cells: [{ id: "cell", label: "Cell", onClick: fail }],
  });
  await act(async () =>
    mustQuery<HTMLButtonElement>(".slot-panel-grid-cell").click(),
  );
  check(
    mustQuery('[role="alert"]').textContent === "Control failed",
    "Grid failure was not shown",
  );
  // A control that its own action switches off keeps focus until it moves on.
  // The test window is hidden, so the browser moves focus without an event.
  const focus = async (control: HTMLElement) => {
    await act(async () => {
      control.focus();
      control.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    });
  };
  let moves = 0;
  const board = (disabled: boolean): GridPanelConfig => ({
    type: "grid",
    title: "Board",
    columns: 2,
    cells: ["a", "b"].map((id) => ({
      id,
      label: id,
      disabled,
      onClick: () => void moves++,
    })),
    actions: [
      {
        id: "refresh",
        label: "Refresh",
        disabled,
        onClick: () => void moves++,
      },
    ],
  });
  for (const selector of [".slot-panel-grid-cell", ".slot-panel-action"]) {
    await render(board(false));
    const control = mustQuery<HTMLButtonElement>(selector);
    await focus(control);
    await render(board(true));
    moves = 0;
    await act(async () => control.click());
    check(
      document.activeElement === control &&
        !control.disabled &&
        control.ariaDisabled === "true" &&
        moves === 0,
      `${selector} lost focus or still acted when it was switched off`,
    );
    const lastCell = [
      ...document.querySelectorAll<HTMLButtonElement>(".slot-panel-grid-cell"),
    ].at(-1);
    check(lastCell?.disabled, "A control without focus stayed enabled");
    await act(async () => {
      control.blur();
      control.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
    check(control.disabled, `${selector} stayed enabled after focus left`);
  }
  let submitted = 0;
  await render({
    type: "cards",
    title: "Review",
    progress: { current: 1, total: 1 },
    card: {
      id: "one",
      attemptId: "attempt",
      front: "hola",
      back: "hello",
      face: "front",
    },
    answerInput: { id: "attempt", placeholder: "Answer" },
    onSubmitAnswer: async () => {
      submitted++;
      throw new Error("Answer failed");
    },
    actions: [],
  });
  const input = mustQuery<HTMLInputElement>("input");
  check(
    input.maxLength === 2000,
    "Answer length did not match the action contract",
  );
  await act(async () => setInputValue(input, "hello"));
  await act(async () => {
    mustQuery<HTMLFormElement>("form").dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );
  });
  check(submitted === 1, "Answer was not submitted");
  check(
    mustQuery('[role="alert"]').textContent === "Answer failed",
    "Answer failure was not shown",
  );
  check(!input.disabled, "Answer remained disabled after failure");
  const answer = Promise.withResolvers<void>();
  const studyCardBase = {
    id: "one",
    attemptId: "two",
    front: "hola",
    back: "hello",
  };
  const studyFront = (
    extra: Omit<CardsPanelFront, "type" | "title" | "progress" | "card">,
  ): SlotState => ({
    badge: null,
    visible: true,
    panel: {
      type: "cards",
      title: "Review",
      progress: { current: 1, total: 1 },
      card: { ...studyCardBase, face: "front" },
      ...extra,
    },
  });
  const studyBack = (
    extra: Omit<CardsPanelRevealed, "type" | "title" | "progress" | "card">,
  ): SlotState => ({
    badge: null,
    visible: true,
    panel: {
      type: "cards",
      title: "Review",
      progress: { current: 1, total: 1 },
      card: { ...studyCardBase, face: "back" },
      ...extra,
    },
  });
  const state = createSlotState(
    studyFront({
      answerInput: { id: "two" },
      onSubmitAnswer: () => answer.promise,
      actions: [],
    }),
    (error) => {
      throw error;
    },
  );
  await act(async () =>
    root.render(
      React.createElement(InlineSlotPanel, {
        slot: {
          id: "study",
          label: "Study",
          icon: "cards",
          priority: 1,
          state,
        },
        onClose: () => {},
      }),
    ),
  );
  const field = mustQuery<HTMLInputElement>(".slot-panel-answer-input");
  // The test window is hidden on macOS, so the browser moves focus without an event.
  await act(async () => {
    field.focus();
    field.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    setInputValue(field, "hello");
  });
  const fieldForm = field.form;
  if (!fieldForm) throw new Error("Answer input is missing its form");
  await act(async () => fieldForm.requestSubmit());
  check(
    document.activeElement === field && field.readOnly && !field.disabled,
    "Checking an answer dropped keyboard focus",
  );
  await act(async () =>
    state.replaceState(
      studyBack({
        result: { status: "success", title: "Correct" },
        actions: [
          { id: "again", label: "Again", onClick: () => {} },
          { id: "easy", label: "Easy", onClick: () => {} },
        ],
      }),
    ),
  );
  check(
    document.activeElement?.textContent === "Again",
    "Turning the card moved focus away from the rating actions",
  );
  await act(async () => answer.resolve());

  // A form taller than its card must still show why saving failed.
  await act(async () =>
    state.replaceState({
      badge: null,
      visible: true,
      panel: {
        type: "form",
        title: "Reminder",
        formId: "reminder",
        fields: Object.fromEntries(
          ["one", "two", "three", "four"].map((key) => [
            key,
            { type: "string" as const, label: key },
          ]),
        ),
        onSubmit: async () => {
          throw new Error("That time has already passed.");
        },
      },
    }),
  );
  const body = mustQuery<HTMLFormElement>(".slot-panel-form");
  body.style.cssText += "height: 120px; overflow-y: auto; flex: none;";
  await act(async () => body.requestSubmit());
  const alert = mustQuery('[role="alert"]', body).getBoundingClientRect();
  const visible = body.getBoundingClientRect();
  check(
    alert.top >= visible.top && alert.bottom <= visible.bottom,
    "A failed form hid its message below the card",
  );
  check(errors.length === 0, "Unhandled promise rejection escaped");
  mustElement("result").textContent =
    "PASS: duplicate action, retries, list controls, section actions, grid cells, answers, focus after a card turns, and visible form errors";
} catch (error) {
  mustElement("result").textContent =
    `FAIL: ${error instanceof Error ? error.message : String(error)}`;
  throw error;
} finally {
  await act(async () => root.unmount());
  window.removeEventListener("unhandledrejection", unhandled);
}
