import React, { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { SlotPanelBase } from "@vokality/ragdoll-extensions/ui";
import { ModalShell } from "../src/components/modal-shell.tsx";
import { mustElement, mustQuery } from "./fixture-fakes.ts";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

const root = createRoot(mustElement("root"));
const opener = mustElement<HTMLButtonElement>("opener");
const background = mustElement<HTMLInputElement>("background");
let closeCalls = 0;
const render = (isOpen: boolean) =>
  root.render(
    React.createElement(
      StrictMode,
      null,
      React.createElement(SlotPanelBase, {
        isOpen,
        onClose: () => {
          closeCalls++;
          render(false);
        },
        panel: {
          type: "list",
          title: "Test panel",
          items: [],
          actions: [{ id: "act", label: "Action", onClick() {} }],
        },
      }),
    ),
  );

try {
  opener.focus();
  await act(async () => render(true));
  const dialog = mustQuery<HTMLDialogElement>("dialog");
  check(dialog.matches(":modal"), "Panel must enter the browser modal layer");
  check(
    dialog.contains(document.activeElement),
    "Opening must move focus into panel",
  );
  await act(async () => {
    background.focus();
  });
  check(
    dialog.contains(document.activeElement),
    "Background must remain inert",
  );
  const nested = document.createElement("dialog");
  nested.innerHTML = "<button>Nested control</button>";
  dialog.append(nested);
  nested.showModal();
  nested.requestClose();
  check(
    dialog.open && closeCalls === 0,
    "Closing a nested dialog must not dismiss its panel",
  );
  nested.remove();
  await act(async () => dialog.requestClose());
  check(closeCalls === 1, "Native cancellation must notify the owner once");
  check(
    dialog.matches(":modal"),
    "Exit animation must retain modal focus ownership",
  );
  await act(
    async () => new Promise<void>((resolve) => setTimeout(resolve, 350)),
  );
  check(!document.querySelector("dialog"), "Closed dialog must unmount");
  check(
    document.activeElement === opener,
    "Closing must restore the opener focus",
  );
  await act(async () => render(true));
  check(
    mustQuery<HTMLDialogElement>("dialog").matches(":modal"),
    "Reopened panel must be modal",
  );
  await act(async () => root.render(null));
  check(
    document.activeElement === opener,
    "Unmount must release focus to opener",
  );
  const settingsModalProps: React.ComponentProps<typeof ModalShell> = {
    title: "Settings",
    maxWidth: 400,
    onClose: () => root.render(null),
    children: React.createElement("input", { "aria-label": "Setting" }),
  };
  await act(async () =>
    root.render(
      React.createElement(
        StrictMode,
        null,
        React.createElement(ModalShell, settingsModalProps),
      ),
    ),
  );
  check(
    mustQuery<HTMLDialogElement>("dialog").matches(":modal"),
    "Settings must be modal",
  );
  await act(async () =>
    mustQuery<HTMLButtonElement>('button[aria-label="Close Settings"]').click(),
  );
  check(
    document.activeElement === opener,
    "Settings close must restore opener focus",
  );
  await act(async () => root.unmount());
  mustElement("result").textContent =
    "PASS: panel and Settings focus, inert background, nested cancellation, animated close, reopen, and unmount";
} catch (error) {
  mustElement("result").textContent =
    `FAIL: ${error instanceof Error ? error.message : String(error)}`;
  console.error(error);
}
