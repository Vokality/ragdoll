import React, { act } from "react";
import { createRoot } from "react-dom/client";
import type {
  SerializedSlotState,
  SlotActionRequest,
} from "@vokality/ragdoll-extensions/slots";
import type {
  ChatMessageDto,
  ConversationItem,
  ConversationViewChange,
  ConversationViewItem,
} from "../shared/conversation.ts";
import type { ToolActivity } from "../shared/extensions.ts";
import type {
  ConversationInputItem,
  InputRequest,
  InputResponse,
  InputTarget,
} from "../shared/tool-input.ts";
import { ConversationPanelService } from "../src/application/conversation-panel-service.ts";
import { ConversationBubbles } from "../src/components/conversation-bubbles.tsx";
import { ActivityIndicator } from "../src/components/tool-activity.tsx";
import "../src/styles/global.css";
import {
  createFakeConversationBubblesProps,
  createFakeElectronAPI,
  mustElement,
  mustQuery,
} from "./fixture-fakes.ts";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const check = (ok: unknown, message: string): void => {
  if (!ok) throw new Error(message);
};

function setFormValue(
  element: HTMLSelectElement | HTMLInputElement,
  value: string,
): void {
  const prototype =
    element instanceof HTMLSelectElement
      ? HTMLSelectElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
  if (!setter) throw new Error("Missing value setter");
  setter.call(element, value);
}

const listState = (
  title: string,
  badge: number | string | null = null,
): SerializedSlotState => ({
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

let publish: ((change: ConversationViewChange) => void) | undefined;
let subscriptions = 0;
const actions: { id: string; request: SlotActionRequest }[] = [];
const states: Record<string, SerializedSlotState | null> = {
  list: listState("Groceries"),
  gone: null,
};

const panels = new ConversationPanelService(
  createFakeElectronAPI({
    getConversationView: async (id) => {
      if (id === "slow")
        return new Promise<SerializedSlotState | null>(() => {});
      return states[id] ?? null;
    },
    executeViewAction: async (id, request) => {
      actions.push({ id, request });
      return { success: false, error: "The list changed. Try again." };
    },
    onConversationViewChanged: (listener) => {
      publish = listener;
      subscriptions++;
      return () => {
        subscriptions--;
      };
    },
  }),
  (error) => {
    throw error;
  },
);

const view = (id: string, label: string): ConversationViewItem => ({
  kind: "view",
  type: "extension",
  id,
  label,
  icon: "notebook",
});

const question = (
  request: InputRequest,
  response?: InputResponse,
): ConversationInputItem => ({
  kind: "input",
  id: `${request.kind}:0`,
  executionId: request.kind,
  index: 0,
  request,
  ...(response ? { response } : {}),
});

const approval: InputRequest = {
  kind: "approval",
  message: "Allow Linear to run “Create issue”?",
  details: [
    { label: "Title", value: "Fix the login redirect" },
    { label: "description", value: "Line one\nLine two" },
  ],
  canRemember: true,
};

const form: InputRequest = {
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

const answers: { target: InputTarget; response: InputResponse }[] = [];
let finish: { resolve: () => void; reject: (error: Error) => void } | undefined;
const pendingAnswer = () => {
  if (!finish) throw new Error("Missing pending answer");
  return finish;
};
let composerFocus = 0;

const root = createRoot(mustElement("root"));
const bubbleProps = createFakeConversationBubblesProps({
  panels,
  loadPreview: async () => null,
  onAnswer: (target, response) => {
    answers.push({ target, response });
    return new Promise<void>((resolve, reject) => {
      finish = { resolve, reject };
    });
  },
  onAnswered: () => {
    composerFocus++;
  },
});

const render = (items: ConversationItem[], isStreaming = false) =>
  act(async () =>
    root.render(
      React.createElement(ConversationBubbles, {
        ...bubbleProps,
        items,
        isStreaming,
      }),
    ),
  );

const button = (name: string): HTMLButtonElement | undefined =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (element) => element.textContent === name,
  );

const mustButton = (name: string): HTMLButtonElement => {
  const found = button(name);
  if (!found) throw new Error(`Missing button: ${name}`);
  return found;
};

const user: ChatMessageDto = {
  id: "u1",
  role: "user",
  content: "Show my groceries",
};
const reply: ChatMessageDto = {
  id: "a1",
  role: "assistant",
  content: "Here they are.",
  phase: "final_answer",
};

try {
  await render([user, view("slow", "Weather")], true);
  check(
    (document.body.textContent ?? "").includes("Loading Weather…") &&
      document.querySelector(".typing-dots"),
    "A new panel must say it is loading while the reply continues",
  );
  await render([user, view("list", "List"), view("gone", "Trip plan"), reply]);
  const panel = document.querySelector<HTMLElement>(".embedded-slot-panel");
  if (
    !panel ||
    panel.getAttribute("aria-label") !== "Groceries" ||
    panel.querySelector('[aria-label="Close"]')
  ) {
    throw new Error(
      "A conversation panel must show its content without a close button",
    );
  }
  check(
    (document.body.textContent ?? "").includes("Trip plan isn’t available"),
    "An unavailable panel must explain what is missing",
  );
  check(
    !document.querySelector(".typing-dots"),
    "A finished reply still shows typing",
  );
  await act(async () => {
    panel
      .querySelector<HTMLElement>(
        ".slot-panel-item button, button.slot-panel-item, [role=button]",
      )
      ?.click();
  });
  check(
    actions.length === 1 &&
      actions[0]?.id === "list" &&
      actions[0]?.request.actionId === "one",
    "A panel click did not reach its own view",
  );
  check(
    (document.body.textContent ?? "").includes("The list changed. Try again."),
    "A rejected panel action must be explained",
  );
  if (!publish) throw new Error("View subscription did not register");
  const emitViewChange = publish;
  await act(async () =>
    emitViewChange({ id: "list", state: listState("Shopping") }),
  );
  check(
    document.querySelector(".embedded-slot-panel")?.ariaLabel === "Shopping",
    "A panel did not follow its extension",
  );
  await act(async () => emitViewChange({ id: "list", state: null }));
  check(
    (document.body.textContent ?? "").includes("List isn’t available"),
    "Turning an extension off left a stale panel",
  );

  // Approval: failure keeps the question, a saved answer replaces it.
  await render([user, question(approval)]);
  check(
    subscriptions === 0,
    "Leaving the conversation kept the view subscription",
  );
  const allow = button("Allow");
  if (!allow || !button("Always allow") || !button("Don’t allow")) {
    throw new Error("Approval must offer every choice");
  }
  check(
    (mustQuery(".approval-card dl").textContent ?? "").includes("Line two"),
    "Approval must show what will be sent",
  );
  allow.focus();
  await act(async () => {
    allow.click();
  });
  await act(async () => {
    allow.click();
  });
  check(answers.length === 1, "A pending answer was sent twice");
  check(document.activeElement === allow, "Answering dropped keyboard focus");
  await act(async () => {
    pendingAnswer().reject(new Error("Lumen is still replying"));
  });
  check(
    document.querySelector('.approval-card [role="alert"]')?.textContent ===
      "Lumen is still replying" && document.activeElement === allow,
    "A failed answer must keep the question and say why",
  );
  await act(async () => {
    mustButton("Always allow").click();
  });
  check(
    JSON.stringify(answers[1]?.response) ===
      JSON.stringify({ action: "approve", remember: true }),
    "Always allow must be sent as a remembered approval",
  );
  mustButton("Always allow").focus();
  await render(
    [user, question(approval, { action: "approve", remember: true })],
    true,
  );
  check(
    (document.querySelector(".answer-record")?.textContent ?? "").includes(
      "You always allow this",
    ) && !document.querySelector(".approval-card"),
    "An answered question must become a record",
  );
  check(composerFocus === 1, "Answering must return focus to the composer");
  await act(async () => {
    pendingAnswer().resolve();
  });

  // Form: invalid input stays local, the answer is readable afterwards.
  await render([user, question(form)]);
  await act(async () => {
    mustButton("Schedule").click();
  });
  const day = mustQuery<HTMLSelectElement>('[data-field="day"]');
  check(
    answers.length === 2 &&
      day.getAttribute("aria-invalid") === "true" &&
      document.activeElement === day,
    "A missing answer must be explained at its field",
  );
  await act(async () => {
    setFormValue(day, "fri");
    day.dispatchEvent(new Event("change", { bubbles: true }));
    const time = mustQuery<HTMLInputElement>('[data-field="time"]');
    setFormValue(time, "15:00");
    time.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    mustButton("Schedule").click();
  });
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
  await act(async () => {
    pendingAnswer().reject(new Error("Could not save"));
  });
  check(
    mustQuery<HTMLSelectElement>('[data-field="day"]').value === "fri" &&
      (document.body.textContent ?? "").includes("Could not save"),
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
  const record = mustQuery(".answer-record").textContent ?? "";
  check(
    record.includes("Friday") &&
      record.includes("No") &&
      /Date.*8.*2027/.test(record) &&
      /Time0?3:00/.test(record),
    "The record must use the labels the user saw",
  );
  await render([user, question(form)]);
  await act(async () => {
    mustButton("Skip").click();
  });
  check(
    answers.at(-1)?.response.action === "decline",
    "Skipping must decline the question",
  );

  // Progress is visible but does not add to the announced status.
  let show: ((next: ToolActivity | null) => void) | undefined;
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
  if (!show) throw new Error("Activity indicator did not subscribe");
  const showActivity = show;
  await act(async () =>
    showActivity({
      label: "Importing notes",
      icon: "notebook",
      progress: { current: 2, total: 5, label: "2 of 5" },
    }),
  );
  const progress = document.querySelector<HTMLProgressElement>(
    ".activity-progress progress",
  );
  check(
    progress?.value === 2 &&
      progress.max === 5 &&
      progress.closest("[aria-hidden]"),
    "Tool progress is missing",
  );
  mustElement("result").textContent =
    "PASS: live panels, approvals, forms, records, focus return and tool progress";
} catch (error) {
  mustElement("result").textContent =
    `FAIL: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`;
}
