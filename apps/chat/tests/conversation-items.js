import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { ConversationPanelService } from "../src/application/conversation-panel-service.ts";
import { ConversationBubbles } from "../src/components/conversation-bubbles.tsx";
import { ActivityIndicator } from "../src/components/tool-activity.tsx";
import "../src/styles/global.css";
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const check = (ok, message) => {
  if (!ok) throw new Error(message);
};
const listState = (title, badge = null) => ({
  badge,
  visible: true,
  panel: {
    type: "list",
    title,
    items: [
      { id: "one", label: "Buy oats", canClick: true, canToggle: false },
      { id: "two", label: "Water the fern", canClick: false, canToggle: false },
    ],
  },
});
let publish;
let subscriptions = 0;
const actions = [];
const states = {
  list: listState("Groceries"),
  gone: null,
};
const panels = new ConversationPanelService(
  {
    getConversationView: async (id) => {
      if (id === "slow") return new Promise(() => {});
      return states[id];
    },
    executeViewAction: async (id, request) => {
      actions.push({ id, request });
      return { success: false, error: "The list changed. Try again." };
    },
    onConversationViewChanged: (listener) => {
      publish = listener;
      subscriptions++;
      return () => subscriptions--;
    },
  },
  (error) => {
    throw error;
  },
);
const view = (id, label) => ({
  kind: "view",
  type: "extension",
  id,
  label,
  icon: "notebook",
});
const question = (request, response) => ({
  kind: "input",
  id: `${request.kind}:0`,
  executionId: request.kind,
  index: 0,
  request,
  ...(response ? { response } : {}),
});
const approval = {
  kind: "approval",
  message: "Allow Linear to run “Create issue”?",
  details: [
    { label: "Title", value: "Fix the login redirect" },
    { label: "description", value: "Line one\nLine two" },
  ],
  canRemember: true,
};
const form = {
  kind: "form",
  message: "When should I schedule the dentist?",
  submitLabel: "Schedule",
  fields: {
    day: {
      type: "select",
      label: "Day",
      required: true,
      options: [
        { value: "mon", label: "Monday" },
        { value: "fri", label: "Friday" },
      ],
    },
    date: { type: "date", label: "Date", default: "2027-01-08" },
    time: { type: "time", label: "Time" },
    reminder: { type: "boolean", label: "Remind me an hour before" },
    notes: { type: "string", label: "Notes", maxLength: 80 },
  },
};
const answers = [];
let finish;
let composerFocus = 0;
const root = createRoot(document.getElementById("root"));
const render = (items, isStreaming = false) =>
  act(async () =>
    root.render(
      React.createElement(ConversationBubbles, {
        items,
        isStreaming,
        panels,
        loadPreview: async () => null,
        onAnswer: (target, response) => {
          answers.push({ target, response });
          return new Promise((resolve, reject) => {
            finish = { resolve, reject };
          });
        },
        onAnswered: () => composerFocus++,
      }),
    ),
  );
const button = (name) =>
  [...document.querySelectorAll("button")].find(
    (element) => element.textContent === name,
  );
const user = { id: "u1", role: "user", content: "Show my groceries" };
const reply = {
  id: "a1",
  role: "assistant",
  content: "Here they are.",
  phase: "final_answer",
};
try {
  await render([user, view("slow", "Weather")], true);
  check(
    document.body.textContent.includes("Loading Weather…") &&
      document.querySelector(".typing-dots"),
    "A new panel must say it is loading while the reply continues",
  );
  await render([
    user,
    view("list", "List"),
    view("gone", "Trip plan"),
    reply,
  ]);
  const panel = document.querySelector(".embedded-slot-panel");
  check(
    panel?.getAttribute("aria-label") === "Groceries" &&
      !panel.querySelector('[aria-label="Close"]'),
    "A conversation panel must show its content without a close button",
  );
  check(
    document.body.textContent.includes("Trip plan isn’t available"),
    "An unavailable panel must explain what is missing",
  );
  check(
    !document.querySelector(".typing-dots"),
    "A finished reply still shows typing",
  );
  await act(async () =>
    panel.querySelector(".slot-panel-item button, button.slot-panel-item, [role=button]")?.click(),
  );
  check(
    actions.length === 1 &&
      actions[0].id === "list" &&
      actions[0].request.actionId === "one",
    "A panel click did not reach its own view",
  );
  check(
    document.body.textContent.includes("The list changed. Try again."),
    "A rejected panel action must be explained",
  );
  await act(async () => publish({ id: "list", state: listState("Shopping") }));
  check(
    document.querySelector(".embedded-slot-panel")?.ariaLabel === "Shopping",
    "A panel did not follow its extension",
  );
  await act(async () => publish({ id: "list", state: null }));
  check(
    document.body.textContent.includes("List isn’t available"),
    "Turning an extension off left a stale panel",
  );

  // Approval: failure keeps the question, a saved answer replaces it.
  await render([user, question(approval)]);
  check(subscriptions === 0, "Leaving the conversation kept the view subscription");
  const allow = button("Allow");
  check(
    allow && button("Always allow") && button("Don’t allow"),
    "Approval must offer every choice",
  );
  check(
    document.querySelector(".approval-card dl").textContent.includes("Line two"),
    "Approval must show what will be sent",
  );
  allow.focus();
  await act(async () => allow.click());
  await act(async () => allow.click());
  check(answers.length === 1, "A pending answer was sent twice");
  check(document.activeElement === allow, "Answering dropped keyboard focus");
  await act(async () => finish.reject(new Error("Lumen is still replying")));
  check(
    document.querySelector('.approval-card [role="alert"]')?.textContent ===
      "Lumen is still replying" && document.activeElement === allow,
    "A failed answer must keep the question and say why",
  );
  await act(async () => button("Always allow").click());
  check(
    JSON.stringify(answers[1].response) ===
      JSON.stringify({ action: "approve", remember: true }),
    "Always allow must be sent as a remembered approval",
  );
  button("Always allow").focus();
  await render(
    [user, question(approval, { action: "approve", remember: true })],
    true,
  );
  check(
    document
      .querySelector(".answer-record")
      ?.textContent.includes("You always allow this") &&
      !document.querySelector(".approval-card"),
    "An answered question must become a record",
  );
  check(composerFocus === 1, "Answering must return focus to the composer");
  await act(async () => finish.resolve());

  // Form: invalid input stays local, the answer is readable afterwards.
  await render([user, question(form)]);
  await act(async () => button("Schedule").click());
  const day = document.querySelector('[data-field="day"]');
  check(
    answers.length === 2 &&
      day.getAttribute("aria-invalid") === "true" &&
      document.activeElement === day,
    "A missing answer must be explained at its field",
  );
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLSelectElement.prototype,
      "value",
    ).set.call(day, "fri");
    day.dispatchEvent(new Event("change", { bubbles: true }));
    const time = document.querySelector('[data-field="time"]');
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    ).set.call(time, "15:00");
    time.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => button("Schedule").click());
  check(
    JSON.stringify(answers[2]) ===
      JSON.stringify({
        target: { executionId: "form", index: 0 },
        response: {
          action: "submit",
          values: {
            day: "fri",
            date: "2027-01-08",
            time: "15:00",
            reminder: false,
          },
        },
      }),
    `Unexpected form answer: ${JSON.stringify(answers[2])}`,
  );
  await act(async () => finish.reject(new Error("Could not save")));
  check(
    document.querySelector('[data-field="day"]').value === "fri" &&
      document.body.textContent.includes("Could not save"),
    "A failed form answer lost what the user entered",
  );
  await render([
    user,
    question(form, {
      action: "submit",
      values: {
        day: "fri",
        date: "2027-01-08",
        time: "15:00",
        reminder: false,
      },
    }),
  ]);
  const record = document.querySelector(".answer-record").textContent;
  check(
    record.includes("Friday") &&
      record.includes("No") &&
      /Date.*8.*2027/.test(record) &&
      /Time0?3:00/.test(record),
    "The record must use the labels the user saw",
  );
  await render([user, question(form)]);
  await act(async () => button("Skip").click());
  check(
    answers.at(-1).response.action === "decline",
    "Skipping must decline the question",
  );

  // Progress is visible but does not add to the announced status.
  let show;
  await act(async () =>
    root.render(
      React.createElement(ActivityIndicator, {
        subscribe: (listener) => {
          show = listener;
          return () => {};
        },
        reportError: () => {},
      }),
    ),
  );
  await act(async () =>
    show({
      label: "Importing notes",
      icon: "notebook",
      progress: { current: 2, total: 5, label: "2 of 5" },
    }),
  );
  const progress = document.querySelector(".activity-progress progress");
  check(
    progress?.value === 2 &&
      progress.max === 5 &&
      progress.closest("[aria-hidden]"),
    "Tool progress is missing",
  );
  document.getElementById("result").textContent =
    "PASS: live panels, approvals, forms, records, focus return and tool progress";
} catch (error) {
  document.getElementById("result").textContent =
    `FAIL: ${error instanceof Error ? error.stack : error}`;
}
