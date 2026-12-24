import { chooseOption } from "./select-helpers.js";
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
let marketplaceFails = true;
let installed = [];
let disabled = [];
const listing = {
  id: "focus",
  name: "Focus",
  description: "Plan a session",
  repository: "example/focus",
  category: "Productivity",
  version: "1.0.0",
  minLumenVersion: "0.1.0",
  sha256: "a".repeat(64),
  compatible: true,
  requiredCapabilities: ["storage"],
  optionalCapabilities: [],
  capabilities: ["tools"],
  releaseNotes: "First release",
};
const service = {
  marketplace: async () => {
    if (marketplaceFails) throw new Error("offline");
    return [listing];
  },
  installMarketplace: async (selection) => {
    check(
      Object.keys(selection).length === 2 &&
        selection.id === listing.id &&
        selection.sha256 === listing.sha256,
      "Review did not pin release",
    );
    installed = [
      {
        ...listing,
        repoUrl: "https://github.com/example/focus",
        marketplaceDigest: listing.sha256,
      },
    ];
    return {
      success: true,
      extensionId: listing.id,
      name: listing.name,
      version: listing.version,
    };
  },
  toggle: async (id) => {
    disabled = disabled.includes(id) ? [] : [id];
    return disabled;
  },
  checkUpdates: async () => [
    {
      extensionId: "focus",
      currentVersion: "1.0.0",
      latestVersion: "1.0.0",
      hasUpdate: false,
    },
  ],

  retryExtension: async () =>
    ++attempts === 1
      ? { success: false, error: "Still unavailable" }
      : { success: true },
  loadOverview: async () => {
    if (failOverview) throw new Error("Extensions could not be loaded");
    if (overviewGate) await overviewGate.promise;
    return {
      available: [
        {
          id: "notes",
          name: "Notes",
          description: "Saved notes",
          canDisable: false,
          activationFailed: attempts < 2,
        },
        ...installed.map((item) => ({ ...item, canDisable: true })),
      ],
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
      disabled,
      installed,
    };
  },
};
const clear = Promise.withResolvers();
const scheduledChanged = new Set();
let scheduledFails = true;
let cancelFails = true;
let scheduledActions = [
  {
    id: "flight",
    title: "Check the flight price",
    instructions: "Look up BA117.\nSay if it fell below £412.",
    when: "Tomorrow at 9:00 AM",
  },
  {
    id: "news",
    title: "Summarize the three most interesting space stories of the week",
    instructions: "Three headlines about space.",
    when: "Friday at 8:00 AM · Weekly",
  },
];
const scheduled = {
  list: async () => {
    if (scheduledFails) throw new Error("offline");
    return scheduledActions;
  },
  subscribe: (callback) => {
    scheduledChanged.add(callback);
    return () => scheduledChanged.delete(callback);
  },
  cancel: async (id) => {
    if (cancelFails) throw new Error("disk full");
    scheduledActions = scheduledActions.filter((action) => action.id !== id);
  },
};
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
      scheduled,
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
  check(visible(".settings-menu-row").length === 7, "Root is not condensed");
  check(visible("input").length === 0, "Detail forms mounted on root");
  await click('[data-settings-page="scheduled"]');
  check(
    visible('[role="alert"]')[0]?.textContent.includes("Nothing was changed"),
    "Scheduled list hid a load failure",
  );
  scheduledFails = false;
  await click('[role="alert"] button');
  const rows = () => visible(".scheduled-section li");
  check(
    rows().length === 2 &&
      rows()[0].textContent.includes("Tomorrow at 9:00 AM") &&
      !visible('[role="alert"]').length,
    "Scheduled list did not recover",
  );
  check(
    !visible(".scheduled-section li p").length,
    "Instructions were not folded away",
  );
  await click(".scheduled-section summary");
  check(
    visible(".scheduled-section li p")[0]?.textContent.includes("BA117"),
    "Instructions cannot be read",
  );
  await click('[aria-label="Cancel Check the flight price"]');
  check(rows().length === 2, "One click cancelled an action");
  const [confirming] = rows();
  check(
    confirming.querySelector("button").offsetWidth < confirming.offsetWidth / 2,
    "Confirming a cancel squeezed the title",
  );
  await click('[aria-label="Confirm cancel Check the flight price"]');
  check(
    rows().length === 2 &&
      visible('[role="alert"]')[0]?.textContent.includes("still scheduled"),
    "A failed cancel looked successful",
  );
  cancelFails = false;
  await click('[aria-label="Cancel Check the flight price"]');
  await click('[aria-label="Confirm cancel Check the flight price"]');
  check(
    rows().length === 1 &&
      !visible('[role="alert"]').length &&
      rows()[0].contains(document.activeElement),
    "Cancelling did not move focus to the next action",
  );
  // A run finished while the page was open.
  scheduledActions = [];
  await act(async () => scheduledChanged.forEach((notify) => notify()));
  check(
    !rows().length && visible(".scheduled-empty").length === 1,
    "A finished action stayed listed",
  );
  await click('[aria-label="Back"]');
  check(
    document.activeElement.dataset.settingsPage === "scheduled",
    "Scheduled did not return focus",
  );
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
  check(
    visible('[role="alert"]')[0]?.textContent.includes("verified catalog"),
    "Offline catalog has no recovery",
  );
  marketplaceFails = false;
  await click('[role="alert"] button');
  const category = visible('[aria-label="Category"]')[0];
  await chooseOption(category, "Games");
  await act(async () => {
    await Promise.all(
      document
        .querySelector("dialog")
        .getAnimations()
        .map((animation) => animation.finished),
    );
    category.click();
  });
  const menu = document.getElementById(category.getAttribute("aria-controls"));
  check(
    menu.scrollHeight <= menu.clientHeight,
    "A short dialog squeezed the category menu",
  );
  await act(async () => category.click());
  check(!visible(".library-row").length, "Category did not filter extensions");
  await chooseOption(category, "Productivity");
  check(category.textContent === "Productivity", "Category did not update");
  await chooseOption(category, "All categories");
  check(category.textContent === "All categories", "Could not clear category");
  const tile = visible(".library-row")[0];
  check(tile.textContent.includes("Focus"), "Marketplace retry failed");
  const search = visible('input[type="search"]')[0];
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    ).set.call(search, "absent");
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  check(!visible(".library-row").length, "Search did not filter extensions");
  await click(".extension-library [role=status] button");
  await click(".library-row");
  check(
    visible(".library-access")[0].textContent.includes("Local storage") &&
      !installed.length,
    "Review skipped",
  );
  await click(".library-detail .btn-primary");
  check(
    installed.length === 1 && visible(".library-detail .switch").length,
    "Install did not refresh controls",
  );
  await click('[aria-label="Back"]');
  check(
    document.activeElement === visible(".library-row")[0],
    "Detail did not return focus",
  );
  await click('[aria-label="Library view"] button:nth-child(2)');
  await click(".library-card .switch");
  check(
    disabled.includes("focus"),
    "Installed extension could not be disabled",
  );
  await click('[aria-label="Library view"] button:nth-child(3)');
  check(
    visible('[role="status"]')[0]?.textContent.includes("up to date"),
    "Missing update result",
  );
  await click('[aria-label="Library view"] button:first-child');
  await click(".library-developer summary");
  const input = visible('input[type="url"]')[0];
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
    visible('input[type="url"]')[0].value ===
      "https://github.com/example/draft",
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
  await click(".library-developer summary");
  check(
    visible('input[type="url"]')[0].value === "",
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
  const clearButton = visible(".btn-danger")[0];
  clearButton.focus();
  await click(".btn-danger");
  check(
    document.activeElement === clearButton &&
      clearButton.textContent === "Confirm clear",
    "Confirming moved keyboard focus",
  );
  await act(async () =>
    clearButton.dispatchEvent(
      new MouseEvent("click", { bubbles: true, detail: 2 }),
    ),
  );
  check(
    !clearButton.disabled && clearButton.textContent === "Confirm clear",
    "A double-click cleared the conversation",
  );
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
    "PASS: previews, retry, catalog search, review, install, disable, updates, focus, Escape and drafts";
} catch (error) {
  document.getElementById("result").textContent =
    `FAIL: ${error.stack ?? error}`;
}
