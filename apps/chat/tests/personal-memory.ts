import { chooseOption } from "./select-helpers.ts";
import {
  createFakeElectronAPI,
  mustElement,
  mustQuery,
} from "./fixture-fakes.ts";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { createSlotState } from "@vokality/ragdoll-extensions/slots";
import type { ExtensionUISlot } from "@vokality/ragdoll-extensions/ui";
import type { ToolActivity } from "../shared/extensions.ts";
import type { ExperienceSnapshot } from "../shared/profile.ts";
import { ProfileSection } from "../src/components/profile-section.tsx";
import { SuggestionChips } from "../src/components/suggestion-chips.tsx";
import { ExperienceService } from "../src/application/experience-service.ts";
import "../src/styles/global.css";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

function check(ok: unknown, message: string): void {
  if (!ok) throw new Error(message);
}

const snapshot: ExperienceSnapshot = {
  profile: {
    name: "Sam",
    nameDeclined: false,
    longTermSummary: null,
    notes: [
      {
        id: "9a582761-bfe1-451f-b8ec-19f345e89a7f",
        text: "Prefers quiet mornings",
        tier: "working",
        createdAt: 1,
        lastUsedAt: 1,
      },
    ],
    revision: 0,
    checkInsEnabled: true,
  },
  needsFirstAction: true,
  busy: false,
  error: null,
};
let changed: (() => void) | undefined;
let beginCount = 0;
let selected = "";
let failSave = false;
let notifyActivity: ((activity: ToolActivity | null) => void) | undefined;
const initialActivity = Promise.withResolvers<ToolActivity | null>();
const service = new ExperienceService(
  createFakeElectronAPI({
    getToolActivity: () => initialActivity.promise,
    onToolActivityChanged: (listener) => {
      notifyActivity = listener;
      return () => {
        notifyActivity = undefined;
      };
    },
    getExperience: async () => structuredClone(snapshot),
    beginExperience: async () => {
      beginCount++;
    },
    saveProfile: async (edit) => {
      if (failSave) throw new Error("Memory changed; reload");
      const existing = new Map(
        snapshot.profile.notes.map((note) => [note.id, note]),
      );
      snapshot.profile = {
        ...snapshot.profile,
        name: edit.name,
        checkInsEnabled: edit.checkInsEnabled,
        notes: edit.notes.map((note) => ({
          ...note,
          createdAt: existing.get(note.id)?.createdAt ?? 1,
          lastUsedAt: existing.get(note.id)?.lastUsedAt ?? 1,
        })),
        nameDeclined: edit.name === null,
        revision: edit.revision + 1,
      };
      changed?.();
    },
    onExperienceChanged: (callback) => {
      changed = callback;
      return () => {
        changed = undefined;
      };
    },
  }),
);

const rootElement = mustElement("root");
const resultElement = mustElement("result");
const root = createRoot(rootElement);
let stop: (() => void) | undefined;

const makeSlot = (
  id: string,
  label: string,
  icon: ExtensionUISlot["icon"],
  suggestion: NonNullable<ExtensionUISlot["suggestion"]>,
): ExtensionUISlot => ({
  id,
  label,
  icon,
  priority: 1,
  suggestion,
  state: createSlotState(
    {
      badge: null,
      visible: true,
      panel: { type: "list", title: label, sections: [] },
    },
    (error) => {
      throw error;
    },
  ),
});

const mustButton = (label: string): HTMLButtonElement => {
  const button = [...document.querySelectorAll("button")].find(
    (b) => b.textContent === label,
  );
  if (!button) throw new Error(`Missing ${label} button`);
  return button;
};

try {
  const seen: (ToolActivity | null)[] = [];
  const stopWatching = service.watchActivity(
    (next) => seen.push(next),
    (error) => {
      throw error;
    },
  );
  if (!notifyActivity) throw new Error("Missing activity listener");
  notifyActivity(null);
  initialActivity.resolve({ label: "Stale lookup", icon: "globe" });
  await initialActivity.promise;
  stopWatching();
  check(
    seen.length === 1 && seen[0] === null && !notifyActivity,
    "A late activity snapshot restored a finished tool or leaked its subscription",
  );
  await act(async () => {
    stop = service.start((error) => {
      throw error;
    });
    await service.refresh();
  });
  await act(async () =>
    root.render(
      React.createElement(SuggestionChips, {
        slots: [
          makeSlot("one", "Tasks", "checklist", {
            label: "Plan my day",
            prompt: "Plan tomorrow.",
          }),
          makeSlot("two", "Timer", "timer", {
            label: "Help me focus",
            prompt: "Start a 30 minute timer.",
          }),
        ],
        onPick: (prompt) => {
          selected = prompt;
        },
      }),
    ),
  );
  check(!document.querySelector("input"), "Onboarding introduced input fields");
  check(
    document.body.textContent.includes("Plan my day") &&
      !document.body.textContent.includes("tic-tac-toe"),
    "Chips are demos rather than everyday actions",
  );
  await act(async () => mustButton("Help me focus").click());
  check(selected.includes("30 minute"), "Chip did not submit its user request");
  await act(async () =>
    root.render(React.createElement(ProfileSection, { service })),
  );
  check(document.body.textContent.includes("Sam"), "Saved name missing");
  check(
    !document.querySelector("input"),
    "Memory review should start in read mode",
  );
  await act(async () => mustButton("Edit memory").click());
  check(
    document.activeElement === document.querySelector("form input"),
    "Editing memory did not focus the form",
  );
  const detail = mustQuery<HTMLTextAreaElement>("textarea");
  const memoryType = mustQuery<HTMLButtonElement>("[role=combobox]");
  check(
    detail.labels.length === 1 &&
      memoryType.labels.length === 1 &&
      detail.labels[0] !== memoryType.labels[0],
    "Memory type and remembered detail must have separate labels",
  );
  check(
    [...document.querySelectorAll("label")].every(
      (label) => label.querySelectorAll("input, textarea, button").length <= 1,
    ),
    "A profile label wraps multiple controls",
  );
  await act(async () => mustButton("Forget").click());
  failSave = true;
  await act(async () => mustQuery<HTMLFormElement>("form").requestSubmit());
  check(
    document.querySelector('[role="alert"]')?.textContent.includes("reload"),
    "Save error missing",
  );
  check(
    snapshot.profile.notes.length === 1,
    "Failed save removed durable memory",
  );
  failSave = false;
  await act(async () => mustQuery<HTMLFormElement>("form").requestSubmit());
  check(snapshot.profile.notes.length === 0, "Forgotten detail remained saved");
  check(
    document.activeElement?.textContent === "Edit memory",
    "Saving memory lost keyboard focus",
  );
  check(rootElement.scrollWidth <= 340, "Profile overflowed compact settings");
  snapshot.profile.notes = Array.from({ length: 75 }, (_, i) => ({
    id: crypto.randomUUID(),
    text: `Birthday ${i} on May 3`,
    tier: "long_term",
    createdAt: 1,
    lastUsedAt: 1,
  }));
  snapshot.profile.longTermSummary = "Birthdays for family and friends.";
  await act(async () => service.refresh());
  check(
    document.body.textContent.includes("Birthdays for family and friends."),
    "Long-term summary missing",
  );
  check(
    document.querySelectorAll("li").length === 20,
    "Long-term facts were not paginated",
  );
  await act(async () => mustButton("Show more facts").click());
  check(
    document.querySelectorAll("li").length === 40,
    "More facts could not be reached",
  );
  await act(async () => mustButton("Edit memory").click());
  await chooseOption(
    mustQuery<HTMLElement>("[role=combobox]"),
    "Working memory",
  );
  await act(async () => mustQuery<HTMLFormElement>("form").requestSubmit());
  check(
    snapshot.profile.notes[0]?.tier === "working",
    "Memory tier edit was not saved",
  );
  check(
    rootElement.scrollWidth <= 340,
    "Two-tier memory overflowed compact settings",
  );
  check(beginCount === 1, "Opening settings restarted onboarding");
  if (!new URLSearchParams(location.search).has("preview")) {
    await act(async () => root.unmount());
    stop?.();
    check(!changed, "Subscription leaked");
  }
  resultElement.textContent =
    "PASS: conversational suggestions, saved memory review, forgetting, save errors, compact layout and cleanup";
} catch (error) {
  resultElement.textContent = `FAIL: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`;
}
