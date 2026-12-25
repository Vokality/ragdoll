import React, { act } from "react";
import { createRoot } from "react-dom/client";
import {
  SlotBar,
  createSlotState,
  type ExtensionUISlot,
  type PresetIconName,
} from "@vokality/ragdoll-extensions/ui";
import { mustElement, mustQuery } from "./fixture-fakes.ts";
import "../src/styles/global.css";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

const root = createRoot(mustElement("root"));
const reportError = (error: unknown) => {
  throw error;
};
const makeSlot = (
  id: string,
  label: string,
  icon: PresetIconName,
  badge: number | string | null,
  priority: number,
): ExtensionUISlot => ({
  id,
  label,
  icon,
  priority,
  state: createSlotState(
    {
      visible: true,
      badge,
      panel: { type: "list", title: label, items: [] },
    },
    reportError,
  ),
});
const slots: ExtensionUISlot[] = [
  makeSlot("tasks.main", "Tasks", "checklist", 3, 6),
  makeSlot("list.main", "Working list", "list", 2, 5),
  makeSlot("timer.main", "Timer", "timer", null, 4),
  makeSlot("notes.main", "Notes", "notebook", 0, 3),
  makeSlot("cards.main", "Flash Cards", "cards", null, 2),
  makeSlot("game.main", "Tic-Tac-Toe", "game", null, 1),
  makeSlot("canvas.main", "Canvas", "canvas", null, 0),
];
const dockOpen = () =>
  mustQuery(".extension-slot-dock").getAttribute("data-open") === "true";

try {
  await act(async () => root.render(React.createElement(SlotBar, { slots })));
  const folder = document.querySelector<HTMLButtonElement>(
    ".extension-slot-folder",
  );
  const tasks = document.querySelector<HTMLButtonElement>(
    '[aria-label="Tasks"]',
  );
  check(folder, "Cards folder missing");
  check(
    folder.getAttribute("aria-expanded") === "false" && !dockOpen(),
    "Folder started open",
  );
  check(folder.textContent?.includes("5"), "Folder missed combined badge");
  check(tasks, "Slot buttons were not kept in the document");
  const icons = [...document.querySelectorAll(".extension-slot-button svg")];
  check(icons.length === slots.length, "A card is missing its icon");
  check(
    new Set(icons.map((icon) => icon.innerHTML)).size === slots.length,
    "Two cards share the same icon artwork",
  );
  const previewIcons = [
    ...document.querySelectorAll(".extension-slot-folder-tile svg"),
  ];
  check(previewIcons.length === 3, "Folder preview is missing stacked icons");
  check(
    previewIcons.every((icon) => icon.getBoundingClientRect().width >= 12),
    "Folder preview icons are too small to read",
  );
  check(
    icons.every((icon) => icon.getAttribute("aria-hidden") === "true"),
    "Decorative icons duplicate the accessible button names",
  );
  check(
    getComputedStyle(mustQuery(".extension-slot-tray")).visibility === "hidden",
    "Dock icons were visible while stacked",
  );
  check(
    folder.getBoundingClientRect().width > 0 &&
      folder.getBoundingClientRect().right <= 401,
    "Folder overflowed compact width",
  );
  await act(async () =>
    mustQuery<HTMLButtonElement>(".extension-slot-folder").click(),
  );
  check(
    mustQuery(".extension-slot-folder").getAttribute("aria-expanded") ===
      "true" && dockOpen(),
    "Clicking the folder did not expand the icons",
  );
  check(
    document.activeElement === tasks,
    "Opening the folder did not focus a card",
  );
  const backdrop = mustQuery<HTMLElement>(".extension-slot-folder-backdrop");
  check(
    backdrop.parentElement === document.body,
    "Folder dim overlay was not attached to the window",
  );
  check(
    getComputedStyle(backdrop).display !== "none",
    "Folder dim overlay stayed hidden after expand",
  );
  const covered = document.elementFromPoint(
    Math.min(200, window.innerWidth / 2),
    Math.min(360, window.innerHeight / 2),
  );
  check(
    covered === backdrop || backdrop.contains(covered),
    "Folder dim overlay did not cover the window",
  );
  check(
    document.documentElement.scrollWidth <=
      document.documentElement.clientWidth + 1,
    "Expanded folder overflowed the window",
  );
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
    mustQuery(".extension-slot-folder").getAttribute("aria-expanded") ===
      "false" && !dockOpen(),
    "Escape did not collapse the folder",
  );
  check(
    document.activeElement === folder,
    "Escape did not return focus to Cards",
  );
  await act(async () =>
    mustQuery<HTMLButtonElement>(".extension-slot-folder").click(),
  );
  await act(async () =>
    mustQuery<HTMLElement>(".extension-slot-folder-backdrop").click(),
  );
  check(
    mustQuery(".extension-slot-folder").getAttribute("aria-expanded") ===
      "false",
    "Backdrop did not collapse the folder",
  );
  await act(async () =>
    mustQuery<HTMLButtonElement>(".extension-slot-folder").click(),
  );
  check(document.activeElement === tasks, "Reopening Cards lost focus");
  await act(async () => tasks.click());
  const dialog = document.querySelector<HTMLDialogElement>("dialog[open]");
  check(
    dialog && dialog.contains(document.activeElement),
    "Opening a card did not focus the panel",
  );
  check(
    folder.getAttribute("aria-expanded") === "false",
    "Choosing a card left the folder open",
  );
  check(
    tasks.getAttribute("aria-pressed") === "true",
    "Choosing a card did not select it",
  );
  await act(async () => dialog.requestClose());
  check(
    document.activeElement === folder,
    "Closing the panel left focus hidden",
  );
  await act(async () =>
    root.render(React.createElement(SlotBar, { slots: slots.slice(0, 1) })),
  );
  check(
    !document.querySelector(".extension-slot-folder") &&
      getComputedStyle(mustQuery('[aria-label="Tasks"]')).visibility !==
        "hidden",
    "A single card still used a folder",
  );
  await act(async () => root.unmount());
  mustElement("result").textContent =
    "PASS: stacked Cards folder expands, collapses, and keeps a compact header";
} catch (error) {
  mustElement("result").textContent =
    `FAIL: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`;
  throw error;
}
