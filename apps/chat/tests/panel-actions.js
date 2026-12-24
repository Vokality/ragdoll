import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { createSlotState } from "@vokality/ragdoll-extensions/slots";
import {
  InlineSlotPanel,
  SlotPanelBase,
} from "../../../packages/ragdoll-extensions/src/ui/slot-panel.tsx";
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const root = createRoot(document.getElementById("root"));
const errors = [];
const unhandled = (event) => {
  errors.push(event.reason);
  event.preventDefault();
};
window.addEventListener("unhandledrejection", unhandled);
const check = (condition, message) => {
  if (!condition) throw new Error(message);
};
const render = (panel) =>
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
  const pending = Promise.withResolvers();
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
  const button = document.querySelector(".slot-panel-action");
  button.focus();
  await act(async () => {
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
    document.querySelector('[role="alert"]').textContent === "Action failed",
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
    const control = document.querySelector(selector);
    check(control?.tagName === "BUTTON", "Control is not keyboard accessible");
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
  const slow = Promise.withResolvers();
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
    const control = document.querySelector(selector);
    control.focus();
    runs = 0;
    await act(async () => control.click());
    await act(async () => control.click());
    check(
      runs <= 1 &&
        document.activeElement === control &&
        control.ariaBusy === "true",
      "A pending row lost focus or ran twice",
    );
  }
  // Saving an entry must not pull focus back from where the user went next.
  const entry = document.querySelector(".slot-entry input");
  entry.focus();
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    ).set.call(entry, "Oats");
    entry.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => entry.form.requestSubmit());
  const elsewhere = document.querySelector(".slot-panel-close");
  elsewhere.focus();
  await act(async () => slow.resolve());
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
    document.querySelector(".slot-panel-grid-cell").click(),
  );
  check(
    document.querySelector('[role="alert"]').textContent === "Control failed",
    "Grid failure was not shown",
  );
  // A control that its own action switches off keeps focus until it moves on.
  // The test window is hidden, so the browser moves focus without an event.
  const focus = async (control) => {
    control.focus();
    await act(async () =>
      control.dispatchEvent(new FocusEvent("focusin", { bubbles: true })),
    );
  };
  let moves = 0;
  const board = (disabled) => ({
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
    const control = document.querySelector(selector);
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
    check(
      [...document.querySelectorAll(".slot-panel-grid-cell")].at(-1).disabled,
      "A control without focus stayed enabled",
    );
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
  const input = document.querySelector("input");
  check(
    input.maxLength === 2000,
    "Answer length did not match the action contract",
  );
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    ).set.call(input, "hello");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () =>
    document
      .querySelector("form")
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  check(submitted === 1, "Answer was not submitted");
  check(
    document.querySelector('[role="alert"]').textContent === "Answer failed",
    "Answer failure was not shown",
  );
  check(!input.disabled, "Answer remained disabled after failure");
  const answer = Promise.withResolvers();
  const study = (face, extra) => ({
    badge: null,
    visible: true,
    panel: {
      type: "cards",
      title: "Review",
      progress: { current: 1, total: 1 },
      card: { id: "one", attemptId: "two", front: "hola", back: "hello", face },
      ...extra,
    },
  });
  const state = createSlotState(
    study("front", {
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
  const field = document.querySelector(".slot-panel-answer-input");
  field.focus();
  // The test window is hidden, so the browser moves focus without an event.
  field.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    ).set.call(field, "hello");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => field.form.requestSubmit());
  check(
    document.activeElement === field && field.readOnly && !field.disabled,
    "Checking an answer dropped keyboard focus",
  );
  await act(async () =>
    state.replaceState(
      study("back", {
        result: { status: "correct", title: "Correct" },
        actions: [
          { id: "again", label: "Again", onClick: () => {} },
          { id: "easy", label: "Easy", onClick: () => {} },
        ],
      }),
    ),
  );
  check(
    document.activeElement.textContent === "Again",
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
            { type: "string", label: key },
          ]),
        ),
        onSubmit: async () => {
          throw new Error("That time has already passed.");
        },
      },
    }),
  );
  const body = document.querySelector(".slot-panel-form");
  body.style.cssText += "height: 120px; overflow-y: auto; flex: none;";
  await act(async () => body.requestSubmit());
  const alert = body.querySelector('[role="alert"]').getBoundingClientRect();
  const visible = body.getBoundingClientRect();
  check(
    alert.top >= visible.top && alert.bottom <= visible.bottom,
    "A failed form hid its message below the card",
  );
  check(errors.length === 0, "Unhandled promise rejection escaped");
  document.getElementById("result").textContent =
    "PASS: duplicate action, retries, list controls, section actions, grid cells, answers, focus after a card turns, and visible form errors";
} catch (error) {
  document.getElementById("result").textContent = `FAIL: ${error.message}`;
  throw error;
} finally {
  await act(async () => root.unmount());
  window.removeEventListener("unhandledrejection", unhandled);
}
