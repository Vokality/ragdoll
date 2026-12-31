import { chooseOption } from "./select-helpers.ts";
import {
  createFakeElectronAPI,
  mustElement,
  mustQuery,
  runScenarios,
} from "./fixture-fakes.ts";
import React, { act, useState } from "react";
import { createRoot } from "react-dom/client";
import type {
  CharacterThemeId,
  CharacterVariantId,
} from "../shared/character.ts";
import type {
  ExtensionInfo,
  InstalledExtension,
  MarketplaceExtension,
} from "../shared/extensions.ts";
import type { ScheduledActionInfo } from "../shared/scheduled-actions.ts";
import { ConnectionManagementService } from "../src/application/connection-management-service.ts";
import { ExperienceService } from "../src/application/experience-service.ts";
import { ExtensionManagementService } from "../src/application/extension-management-service.ts";
import { ScheduledActionService } from "../src/application/scheduled-action-service.ts";
import { SettingsModal } from "../src/components/settings-modal.tsx";
import "../src/styles/global.css";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

type Deferred<T> = ReturnType<typeof Promise.withResolvers<T>>;

function check(ok: unknown, message: string): void {
  if (!ok) throw new Error(message);
}

function setInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  if (!setter) throw new Error("Missing HTMLInputElement value setter");
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

const visible = <T extends HTMLElement = HTMLElement>(selector: string): T[] =>
  [...document.querySelectorAll<T>(selector)].filter((node) =>
    node.checkVisibility(),
  );

const click = async (selector: string): Promise<void> => {
  const button = visible(selector)[0];
  if (!button) throw new Error(`Missing ${selector}`);
  await act(async () => button.click());
};

const title = (): string | null | undefined =>
  document.querySelector("dialog[open]")?.getAttribute("aria-label");

function createMarketplaceListing(): MarketplaceExtension {
  return {
    id: "focus",
    name: "Focus",
    description: "Plan a session",
    repository: "example/focus",
    category: "Productivity",
    version: "1.0.0",
    asset: "ragdoll-extension-focus-1.0.0.tar.gz",
    minLumenVersion: "0.1.0",
    sha256: "a".repeat(64),
    compatible: true,
    icon: false,
    preview: false,
    featured: false,
    requiredCapabilities: ["storage"],
    optionalCapabilities: [],
    capabilities: ["tools"],
    releaseNotes: "First release",
  };
}

function createInitialScheduledActions(): ScheduledActionInfo[] {
  return [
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
}

interface SettingsHarnessOptions {
  failOverview?: boolean;
  marketplaceFails?: boolean;
  scheduledFails?: boolean;
  cancelFails?: boolean;
  notesFailInitially?: boolean;
}

interface SettingsHarness {
  failOverview: boolean;
  saveChoice: () => Promise<boolean>;
  overviewGate: Deferred<void> | null;
  marketplaceFails: boolean;
  scheduledFails: boolean;
  cancelFails: boolean;
  installed: InstalledExtension[];
  disabled: string[];
  scheduledActions: ScheduledActionInfo[];
  readonly clear: Deferred<boolean>;
  notifyScheduledChanged: () => Promise<void>;
}

async function withSettingsHarness(
  fn: (harness: SettingsHarness) => Promise<void>,
  options: SettingsHarnessOptions = {},
): Promise<void> {
  const listing = createMarketplaceListing();
  const scheduledChanged = new Set<() => void>();
  const notesFailInitially = options.notesFailInitially ?? false;
  let attempts = 0;

  const harness: SettingsHarness = {
    failOverview: options.failOverview ?? false,
    saveChoice: async () => true,
    overviewGate: null,
    marketplaceFails: options.marketplaceFails ?? false,
    scheduledFails: options.scheduledFails ?? false,
    cancelFails: options.cancelFails ?? false,
    installed: [],
    disabled: [],
    scheduledActions: createInitialScheduledActions(),
    clear: Promise.withResolvers<boolean>(),
    notifyScheduledChanged: async () => {
      await act(async () => scheduledChanged.forEach((notify) => notify()));
    },
  };

  const service = new ExtensionManagementService(
    createFakeElectronAPI({
      getExtensionMarketplace: async () => {
        if (harness.marketplaceFails) throw new Error("offline");
        return [listing];
      },
      installMarketplaceExtension: async (selection) => {
        check(
          Object.keys(selection).length === 2 &&
            selection.id === listing.id &&
            selection.sha256 === listing.sha256,
          "Review did not pin release",
        );
        harness.installed = [
          {
            id: listing.id,
            name: listing.name,
            version: listing.version,
            description: listing.description,
            path: "/tmp/extensions/focus",
            repoUrl: "https://github.com/example/focus",
            installedAt: "2026-01-01T00:00:00.000Z",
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
      getDisabledExtensions: async () => [...harness.disabled],
      setDisabledExtensions: async (extensionIds) => {
        harness.disabled = [...extensionIds];
        return { success: true };
      },
      checkExtensionUpdates: async () => [
        {
          extensionId: "focus",
          currentVersion: "1.0.0",
          repoUrl: "https://github.com/example/focus",
          latestVersion: "1.0.0",
          hasUpdate: false,
        },
      ],
      retryExtension: async () =>
        ++attempts === 1
          ? { success: false, error: "Still unavailable" }
          : { success: true },
      getDiscoveredExtensions: async () => {
        if (harness.failOverview) {
          throw new Error("Extensions could not be loaded");
        }
        if (harness.overviewGate) await harness.overviewGate.promise;
        return [
          {
            packageName: "@vokality/ragdoll-extension-notes",
            id: "notes",
            name: "Notes",
            description: "Saved notes",
            canDisable: false,
            activationFailed: notesFailInitially && attempts < 2,
            hasConfigSchema: false,
            hasOAuth: false,
          },
          ...harness.installed.map((item): ExtensionInfo => ({
            packageName: `@example/${item.id}`,
            id: item.id,
            name: item.name,
            description: item.description,
            canDisable: true,
            hasConfigSchema: false,
            hasOAuth: false,
            manifest: {
              version: listing.version,
              capabilities: listing.capabilities,
              requiredCapabilities: listing.requiredCapabilities,
              optionalCapabilities: listing.optionalCapabilities,
            },
          })),
        ];
      },
      getUserInstalledExtensions: async () => [...harness.installed],
    }),
  );

  const scheduled = new ScheduledActionService(
    createFakeElectronAPI({
      getScheduledActions: async () => {
        if (harness.scheduledFails) throw new Error("offline");
        return [...harness.scheduledActions];
      },
      onScheduledActionsChanged: (callback) => {
        scheduledChanged.add(callback);
        return () => {
          scheduledChanged.delete(callback);
        };
      },
      cancelScheduledAction: async (id) => {
        if (harness.cancelFails) return { success: false, error: "disk full" };
        harness.scheduledActions = harness.scheduledActions.filter(
          (action) => action.id !== id,
        );
        return { success: true };
      },
    }),
  );

  const experience = new ExperienceService(createFakeElectronAPI());
  const connections = new ConnectionManagementService(createFakeElectronAPI());

  function Fixture() {
    const [theme, setTheme] = useState<CharacterThemeId>("default");
    const [variant, setVariant] = useState<CharacterVariantId>("human");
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
        appUpdate: null,
        isOpen: open,
        onClose: () => setOpen(false),
        service,
        experience,
        connections,
        scheduled,
        currentTheme: theme,
        currentVariant: variant,
        onThemeChange: async (value) => {
          setTheme(value);
          return true;
        },
        onVariantChange: async (value) => {
          if (!(await harness.saveChoice())) return false;
          setVariant(value);
          return true;
        },
        onClearConversation: () => harness.clear.promise,
        onConfigureProvider: () => {},
      }),
    );
  }

  const root = createRoot(mustElement("root"));
  try {
    mustElement("opener").focus();
    await act(async () =>
      root.render(
        React.createElement(
          React.StrictMode,
          null,
          React.createElement(Fixture),
        ),
      ),
    );
    await fn(harness);
  } finally {
    await act(async () => root.unmount());
  }
  check(
    scheduledChanged.size === 0,
    "Settings leaked a scheduled-action subscription",
  );
}

const resultElement = mustElement("result");

try {
  await runScenarios([
    [
      "root condensation, initial heading focus, and scheduled actions lifecycle",
      () =>
        withSettingsHarness(
          async (harness) => {
            check(title() === "Settings", "Settings did not open at root");
            check(
              document.activeElement?.tagName === "H2",
              "Initial Settings heading not focused",
            );
            check(
              visible(".settings-menu-row").length === 7,
              "Root is not condensed",
            );
            check(
              visible("input").length === 0,
              "Detail forms mounted on root",
            );
            await click('[data-settings-page="scheduled"]');
            check(
              visible('[role="alert"]')[0]?.textContent.includes(
                "Nothing was changed",
              ),
              "Scheduled list hid a load failure",
            );
            harness.scheduledFails = false;
            await click('[role="alert"] button');
            const rows = () => visible<HTMLLIElement>(".scheduled-section li");
            check(
              rows().length === 2 &&
                rows()[0]?.textContent.includes("Tomorrow at 9:00 AM") &&
                !visible('[role="alert"]').length,
              "Scheduled list did not recover",
            );
            check(
              !visible(".scheduled-section li p").length,
              "Instructions were not folded away",
            );
            await click(".scheduled-section summary");
            check(
              visible(".scheduled-section li p")[0]?.textContent.includes(
                "BA117",
              ),
              "Instructions cannot be read",
            );
            await click('[aria-label="Cancel Check the flight price"]');
            check(rows().length === 2, "One click cancelled an action");
            const [confirming] = rows();
            if (!confirming) throw new Error("Missing scheduled action row");
            check(
              mustQuery<HTMLButtonElement>("button", confirming).offsetWidth <
                confirming.offsetWidth / 2,
              "Confirming a cancel squeezed the title",
            );
            await click('[aria-label="Confirm cancel Check the flight price"]');
            check(
              rows().length === 2 &&
                visible('[role="alert"]')[0]?.textContent.includes(
                  "still scheduled",
                ),
              "A failed cancel looked successful",
            );
            harness.cancelFails = false;
            await click('[aria-label="Cancel Check the flight price"]');
            await click('[aria-label="Confirm cancel Check the flight price"]');
            check(
              rows().length === 1 &&
                !visible('[role="alert"]').length &&
                rows()[0]?.contains(document.activeElement),
              "Cancelling did not move focus to the next action",
            );
            // A run finished while the page was open.
            harness.scheduledActions = [];
            await harness.notifyScheduledChanged();
            check(
              !rows().length && visible(".scheduled-empty").length === 1,
              "A finished action stayed listed",
            );
            await click('[aria-label="Back"]');
            check(
              document.activeElement instanceof HTMLElement &&
                document.activeElement.dataset.settingsPage === "scheduled",
              "Scheduled did not return focus",
            );
          },
          { scheduledFails: true, cancelFails: true },
        ),
    ],
    [
      "appearance preview, save retry stability, palette filter, and back focus",
      () =>
        withSettingsHarness(async (harness) => {
          await click('[data-settings-page="appearance"]');
          check(title() === "Appearance", "Appearance route missing");
          check(
            document.activeElement?.tagName === "H2",
            "Detail heading not focused",
          );
          const selected = () =>
            visible('.appearance-cast [aria-pressed="true"]')[0]?.ariaLabel;
          check(
            visible(".appearance-cast canvas").length === 5 &&
              selected() === "Milo",
            "Cast missing or wrong default",
          );
          await Promise.all(
            mustQuery("dialog")
              .getAnimations({ subtree: true })
              .filter(
                (animation) =>
                  animation.effect?.getComputedTiming().iterations !== Infinity,
              )
              .map((animation) => animation.finished),
          );
          const preview = visible<HTMLCanvasElement>(
            ".appearance-stage canvas",
          )[0];
          if (!preview) throw new Error("Missing appearance preview canvas");
          const geometry = () => {
            const dialog = mustQuery<HTMLDialogElement>("dialog");
            const cast = visible(".appearance-cast")[0];
            const themes = visible(".appearance-themes")[0];
            if (!cast || !themes) {
              throw new Error("Missing appearance controls");
            }
            return [
              dialog.offsetHeight,
              preview.offsetWidth,
              preview.offsetHeight,
              cast.getBoundingClientRect().top,
              themes.getBoundingClientRect().top,
            ].join(",");
          };
          const initialLayout = geometry();
          const assertStable = () => {
            check(
              visible(".appearance-stage canvas")[0] === preview,
              "Changing appearance replaced the canvas",
            );
            check(
              geometry() === initialLayout,
              "Saving moved the character controls",
            );
          };
          const saving = Promise.withResolvers<boolean>();
          harness.saveChoice = () => saving.promise;
          await click('[aria-label="Maple"]');
          assertStable();
          check(
            selected() === "Milo" &&
              visible('[role="status"]')[0]?.textContent.includes("Saving"),
            "Selection changed before save",
          );
          await act(async () => saving.resolve(false));
          assertStable();
          check(
            selected() === "Milo" &&
              visible('[role="status"]')[0]?.textContent.includes("retry"),
            "Failed save lost selection",
          );
          harness.saveChoice = async () => true;
          await click('[aria-label="Maple"]');
          assertStable();
          check(
            selected() === "Maple" &&
              visible(".appearance-stage canvas")[0]?.ariaLabel === "Maple",
            "Retry did not update preview",
          );
          await click(".appearance-themes button:last-child");
          assertStable();
          check(
            preview.style.filter === "grayscale(1)",
            "Palette did not update the live preview",
          );
          for (const action of visible(".appearance-actions button")) {
            await act(async () => action.click());
          }
          await click('[aria-label="Back"]');
          check(
            document.activeElement instanceof HTMLElement &&
              document.activeElement.dataset.settingsPage === "appearance",
            "Back did not restore menu focus",
          );
          check(
            !document.querySelector(".appearance-stage canvas"),
            "Hidden preview stayed mounted",
          );
        }),
    ],
    [
      "extensions features retry and library catalog filter, install, disable, and updates",
      () =>
        withSettingsHarness(
          async (harness) => {
            await click('[data-settings-page="extensions"]');
            check(
              visible(".settings-menu-row").length === 3,
              "Extensions submenu missing",
            );
            await click('[data-settings-page="features"]');
            await click('[aria-label="Retry Notes"]');
            check(
              visible('[role="alert"]')[0]?.textContent.includes(
                "Still unavailable",
              ),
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
              visible('[role="alert"]')[0]?.textContent.includes(
                "Couldn’t load the extension library",
              ),
              "Offline catalog has no recovery",
            );
            harness.marketplaceFails = false;
            await click('[role="alert"] button');
            const category = visible<HTMLButtonElement>(
              '[aria-label="Category"]',
            )[0];
            if (!category) throw new Error("Missing category select");
            await chooseOption(category, "Games");
            await act(async () => {
              await Promise.all(
                mustQuery("dialog")
                  .getAnimations()
                  .map((animation) => animation.finished),
              );
              category.click();
            });
            const controlsId = category.getAttribute("aria-controls");
            if (!controlsId) {
              throw new Error("Category select missing aria-controls");
            }
            const menu = mustElement(controlsId);
            check(
              menu.scrollHeight <= menu.clientHeight,
              "A short dialog squeezed the category menu",
            );
            await act(async () => category.click());
            check(
              !visible(".library-row").length,
              "Category did not filter extensions",
            );
            await chooseOption(category, "Productivity");
            check(
              category.textContent === "Productivity",
              "Category did not update",
            );
            await chooseOption(category, "All categories");
            check(
              category.textContent === "All categories",
              "Could not clear category",
            );
            const tile = visible(".library-row")[0];
            check(
              tile?.textContent.includes("Focus"),
              "Marketplace retry failed",
            );
            const search = visible<HTMLInputElement>('input[type="search"]')[0];
            if (!search) throw new Error("Missing extension search input");
            await act(async () => {
              setInputValue(search, "absent");
            });
            check(
              !visible(".library-row").length,
              "Search did not filter extensions",
            );
            await click(".extension-library [role=status] button");
            await click(".library-row");
            check(
              visible(".library-access")[0]?.textContent.includes(
                "Saving data on this device",
              ) && !harness.installed.length,
              "Review skipped",
            );
            await click(".library-detail .btn-primary");
            check(
              harness.installed.length === 1 &&
                visible(".library-detail .switch").length,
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
              harness.disabled.includes("focus"),
              "Installed extension could not be disabled",
            );
            await click('[aria-label="Library view"] button:nth-child(3)');
            check(
              visible('[role="status"]')[0]?.textContent.includes("up to date"),
              "Missing update result",
            );
          },
          { marketplaceFails: true, notesFailInitially: true },
        ),
    ],
    [
      "library draft preservation, Escape navigation, close/reopen reset, and integrations load recovery",
      () =>
        withSettingsHarness(async (harness) => {
          await click('[data-settings-page="extensions"]');
          await click('[data-settings-page="library"]');
          await click(".library-developer summary");
          const input = visible<HTMLInputElement>('input[type="url"]')[0];
          if (!input) throw new Error("Missing developer URL input");
          await act(async () => {
            setInputValue(input, "https://github.com/example/draft");
          });
          await click('[aria-label="Back"]');
          check(title() === "Extensions", "Library back skipped parent");
          await click('[data-settings-page="library"]');
          check(
            visible<HTMLInputElement>('input[type="url"]')[0]?.value ===
              "https://github.com/example/draft",
            "Navigation discarded draft",
          );
          const cancel = new Event("cancel", { cancelable: true });
          await act(async () =>
            mustQuery("dialog[open]").dispatchEvent(cancel),
          );
          check(
            cancel.defaultPrevented && title() === "Extensions",
            "Escape did not navigate back",
          );
          await click('[aria-label="Close Settings"]');
          check(
            !document.querySelector("dialog"),
            "Close did not unmount settings",
          );
          check(
            document.activeElement?.id === "opener",
            "Close lost original focus",
          );
          await click("#reopen");
          check(title() === "Settings", "Reopen retained old route");
          await click('[data-settings-page="extensions"]');
          await click('[data-settings-page="library"]');
          await click(".library-developer summary");
          check(
            visible<HTMLInputElement>('input[type="url"]')[0]?.value === "",
            "Closed settings retained discarded draft",
          );
          await click('[aria-label="Close Settings"]');
          harness.failOverview = true;
          await click("#reopen");
          await click('[data-settings-page="extensions"]');
          await click('[data-settings-page="integrations"]');
          check(
            visible('[role="alert"]')[0]?.textContent.includes(
              "Extensions could not be loaded",
            ),
            "Failed load left an empty settings page",
          );
          harness.failOverview = false;
          harness.overviewGate = Promise.withResolvers<void>();
          await click('[role="alert"] button');
          check(
            visible('[role="status"]')[0]?.textContent ===
              "Loading extensions…",
            "Retry did not show actual loading",
          );
          await act(async () => harness.overviewGate?.resolve());
          check(
            !visible('[role="alert"]').length &&
              !visible('[role="status"]').length,
            "Completed load retained a stale status",
          );
          check(
            visible(".settings-description")[0]?.textContent.includes(
              "No integrations",
            ),
            "Empty integration state missing",
          );
        }),
    ],
    [
      "data clear confirmation focus, double-click guard, and failure retry",
      () =>
        withSettingsHarness(async (harness) => {
          await click('[data-settings-page="data"]');
          const clearButton = visible<HTMLButtonElement>(".btn-danger")[0];
          if (!clearButton) throw new Error("Missing clear button");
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
            !clearButton.disabled &&
              clearButton.textContent === "Confirm clear",
            "A double-click cleared the conversation",
          );
          await click(".confirm");
          check(
            visible<HTMLButtonElement>(".confirm")[0]?.disabled,
            "Clear could be triggered twice",
          );
          await act(async () => harness.clear.resolve(false));
          check(
            visible('[role="alert"]')[0]?.textContent.includes(
              "clear your conversation",
            ),
            "Clear failure had no explanation",
          );
          check(
            visible<HTMLButtonElement>(".btn-danger")[0]?.disabled === false,
            "Clear did not allow retry",
          );
        }),
    ],
  ]);
  resultElement.textContent =
    "PASS: previews, retry, catalog search, review, install, disable, updates, focus, Escape and drafts";
} catch (error) {
  resultElement.textContent = `FAIL: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`;
}
