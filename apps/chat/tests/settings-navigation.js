import React, { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { SettingsModal } from "../src/components/settings-modal.tsx";
import "../src/styles/global.css";
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const check = (ok, message) => {
  if (!ok) throw new Error(message);
};
const root = createRoot(document.getElementById("root"));
let failOverview = false;
let saveChoice = async () => true;
let overviewGate = null;
let attempts = 0;
const service = {
  retryBuiltIn: async () =>
    ++attempts === 1
      ? { success: false, error: "Still unavailable" }
      : { success: true },
  loadOverview: async () => {
    if (failOverview) throw new Error("Extensions could not be loaded");
    if (overviewGate) await overviewGate.promise;
    return {
      available: [],
      builtIn: [
        {
          id: "notes",
          name: "Notes",
          description: "Saved notes",
          canDisable: false,
          activationFailed: attempts < 2,
        },
      ],
      configurable: [],
      disabled: [],
      installed: [],
    };
  },
};
const clear = Promise.withResolvers();
function Fixture() {
  const [theme, setTheme] = useState("default");
  const [variant, setVariant] = useState("human");
  const [open, setOpen] = useState(true);
  return React.createElement(
    React.Fragment,
    null,
    React.createElement(
      "button",
      { id: "reopen", onClick: () => setOpen(true) },
      "Reopen",
    ),
    React.createElement(SettingsModal, {
      isOpen: open,
      onClose: () => setOpen(false),
      service,
      experience: {},
      connections: {},
      currentTheme: theme,
      currentVariant: variant,
      onThemeChange: async (value) => {
        setTheme(value);
        return true;
      },
      onVariantChange: async (value) => {
        if (!(await saveChoice())) return false;
        setVariant(value);
        return true;
      },
      onClearConversation: () => clear.promise,
      onConfigureProvider: () => {},
    }),
  );
}
const visible = (selector) =>
  [...document.querySelectorAll(selector)].filter((node) =>
    node.checkVisibility(),
  );
const click = async (selector) => {
  const button = visible(selector)[0];
  check(button, `Missing ${selector}`);
  await act(async () => button.click());
};
const title = () =>
  document.querySelector("dialog[open]")?.getAttribute("aria-label");
try {
  document.getElementById("opener").focus();
  await act(async () =>
    root.render(
      React.createElement(React.StrictMode, null, React.createElement(Fixture)),
    ),
  );
  check(title() === "Settings", "Settings did not open at root");
  check(visible(".settings-menu-row").length === 6, "Root is not condensed");
  check(visible("input").length === 0, "Detail forms mounted on root");
  await click('[data-settings-page="appearance"]');
  check(title() === "Appearance", "Appearance route missing");
  check(document.activeElement.tagName === "H2", "Detail heading not focused");
  const selected = () =>
    visible('.appearance-cast [aria-pressed="true"]')[0]?.ariaLabel;
  check(
    visible(".appearance-cast canvas").length === 5 && selected() === "Milo",
    "Cast missing or wrong default",
  );
  await Promise.all(
    document
      .querySelector("dialog")
      .getAnimations({ subtree: true })
      .filter(
        (animation) =>
          animation.effect.getComputedTiming().iterations !== Infinity,
      )
      .map((animation) => animation.finished),
  );
  const preview = visible(".appearance-stage canvas")[0];
  const geometry = () =>
    [
      document.querySelector("dialog").offsetHeight,
      preview.offsetWidth,
      preview.offsetHeight,
      visible(".appearance-cast")[0].getBoundingClientRect().top,
      visible(".appearance-themes")[0].getBoundingClientRect().top,
    ].join(",");
  const initialLayout = geometry();
  const assertStable = () => {
    check(
      visible(".appearance-stage canvas")[0] === preview,
      "Changing appearance replaced the canvas",
    );
    check(geometry() === initialLayout, "Saving moved the character controls");
  };
  const saving = Promise.withResolvers();
  saveChoice = () => saving.promise;
  await click('[aria-label="Maple"]');
  assertStable();
  check(
    selected() === "Milo" &&
      visible('[role="status"]')[0].textContent.includes("Saving"),
    "Selection changed before save",
  );
  await act(async () => saving.resolve(false));
  assertStable();
  check(
    selected() === "Milo" &&
      visible('[role="status"]')[0].textContent.includes("retry"),
    "Failed save lost selection",
  );
  saveChoice = async () => true;
  await click('[aria-label="Maple"]');
  assertStable();
  check(
    selected() === "Maple" &&
      visible(".appearance-stage canvas")[0].ariaLabel === "Maple",
    "Retry did not update preview",
  );
  await click(".appearance-themes button:last-child");
  assertStable();
  check(
    preview.style.filter === "grayscale(1)",
    "Palette did not update the live preview",
  );
  for (const action of visible(".appearance-actions button"))
    await act(async () => action.click());
  await click('[aria-label="Back"]');
  check(
    document.activeElement.dataset.settingsPage === "appearance",
    "Back did not restore menu focus",
  );
  await click('[data-settings-page="extensions"]');
  check(
    visible(".settings-menu-row").length === 3,
    "Extensions submenu missing",
  );
  await click('[data-settings-page="features"]');
  await click('[aria-label="Retry Notes"]');
  check(
    visible('[role="alert"]')[0]?.textContent.includes("Still unavailable"),
    "Feature failure was hidden",
  );
  await click('[aria-label="Retry Notes"]');
  check(
    !visible('[aria-label="Retry Notes"]').length &&
      !visible('[role="alert"]').length,
    "Recovered feature still failed",
  );
  await click('[aria-label="Back"]');
  await click('[data-settings-page="library"]');
  const input = visible("input")[0];
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    ).set.call(input, "https://github.com/example/draft");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click('[aria-label="Back"]');
  check(title() === "Extensions", "Library back skipped parent");
  check(
    !document.querySelector(".appearance-stage canvas"),
    "Hidden preview stayed mounted",
  );
  await click('[data-settings-page="library"]');
  check(
    visible("input")[0].value === "https://github.com/example/draft",
    "Navigation discarded draft",
  );
  const cancel = new Event("cancel", { cancelable: true });
  await act(async () =>
    document.querySelector("dialog[open]").dispatchEvent(cancel),
  );
  check(
    cancel.defaultPrevented && title() === "Extensions",
    "Escape did not navigate back",
  );
  await click('[aria-label="Close Settings"]');
  check(!document.querySelector("dialog"), "Close did not unmount settings");
  check(document.activeElement.id === "opener", "Close lost original focus");
  await click("#reopen");
  check(title() === "Settings", "Reopen retained old route");
  await click('[data-settings-page="extensions"]');
  await click('[data-settings-page="library"]');
  check(
    visible("input")[0].value === "",
    "Closed settings retained discarded draft",
  );
  await click('[aria-label="Close Settings"]');
  failOverview = true;
  await click("#reopen");
  await click('[data-settings-page="extensions"]');
  await click('[data-settings-page="integrations"]');
  check(
    visible('[role="alert"]')[0]?.textContent.includes(
      "Extensions could not be loaded",
    ),
    "Failed load left an empty settings page",
  );
  failOverview = false;
  overviewGate = Promise.withResolvers();
  await click('[role="alert"] button');
  check(
    visible('[role="status"]')[0]?.textContent === "Loading extensions…",
    "Retry did not show actual loading",
  );
  await act(async () => overviewGate.resolve());
  check(
    !visible('[role="alert"]').length && !visible('[role="status"]').length,
    "Completed load retained a stale status",
  );
  check(
    visible(".settings-description")[0]?.textContent.includes(
      "No integrations",
    ),
    "Empty integration state missing",
  );
  await click('[aria-label="Back"]');
  await click('[aria-label="Back"]');
  await click('[data-settings-page="data"]');
  await click(".btn-danger");
  await click(".confirm");
  check(visible(".confirm")[0].disabled, "Clear could be triggered twice");
  await act(async () => clear.resolve(false));
  check(
    visible('[role="alert"]')[0]?.textContent.includes(
      "clear your conversation",
    ),
    "Clear failure had no explanation",
  );
  check(
    visible(".btn-danger")[0]?.disabled === false,
    "Clear did not allow retry",
  );
  await act(async () => root.unmount());
  document.getElementById("result").textContent =
    "PASS: character previews, save failure and retry, themes, settings hierarchy, focus, Escape and drafts";
} catch (error) {
  document.getElementById("result").textContent =
    `FAIL: ${error.stack ?? error}`;
}
