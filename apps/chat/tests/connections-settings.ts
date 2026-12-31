import { chooseOption } from "./select-helpers.ts";
import {
  createFakeElectronAPI,
  mustElement,
  mustQuery,
  runScenarios,
} from "./fixture-fakes.ts";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import type {
  CatalogPage,
  CatalogSearch,
  ConnectionListing,
} from "../shared/connection-catalog.ts";
import {
  connectionSaveSchema,
  type ConnectionSave,
  type ConnectionInfo,
} from "../shared/connections.ts";
import type { OperationResult } from "../shared/operation.ts";
import {
  ConnectionsSection,
  type ConnectionsNavigation,
} from "../src/components/connections-section.tsx";
import { ConnectionManagementService } from "../src/application/connection-management-service.ts";
import "../src/styles/global.css";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

type Deferred<T> = ReturnType<typeof Promise.withResolvers<T>>;

function check(value: unknown, message: string): void {
  if (!value) throw new Error(message);
}

const button = (label: string): HTMLButtonElement | undefined =>
  [...document.querySelectorAll("button")].find(
    (element) => element.textContent === label,
  );

const mustButton = (label: string): HTMLButtonElement => {
  const element = button(label);
  if (!element) throw new Error(`Missing ${label}`);
  return element;
};

const change = async (
  element: HTMLInputElement | HTMLTextAreaElement,
  value: string,
): Promise<void> =>
  act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      element instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype,
      "value",
    )?.set;
    if (!setter) throw new Error("Missing HTMLInputElement value setter");
    setter.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });

const submitSearch = async (
  search: HTMLInputElement,
  text: string,
): Promise<void> => {
  await change(search, text);
  await act(async () => mustButton("Search").click());
};

const findListing = (name: string): HTMLButtonElement | undefined =>
  [...document.querySelectorAll<HTMLButtonElement>(".marketplace-item")].find(
    (el) => el.querySelector("strong")?.textContent === name,
  );

const mustListing = (name: string): HTMLButtonElement => {
  const element = findListing(name);
  if (!element) throw new Error(`Missing listing ${name}`);
  return element;
};

function createCatalogListing(): ConnectionListing {
  return {
    name: "Archive",
    transport: "streamable-http",
    description: "Search archives",
    serverUrl: "https://archive.example/mcp",
    authentication: { type: "oauth" },
    origin: { registry: "github", serverName: "org.example/archive" },
  };
}

interface ConnectionsHarness {
  readonly listing: ConnectionListing;
  records: ConnectionInfo[];
  submitted?: ConnectionSave;
  failSave?: boolean;
  pending: Deferred<OperationResult> | undefined;
  readonly searches: CatalogSearch[];
  readonly stale: Deferred<CatalogPage>;
  readonly navigation: React.RefObject<ConnectionsNavigation | null>;
  emit: () => void;
}

async function withConnectionsHarness(
  fn: (harness: ConnectionsHarness) => Promise<void>,
): Promise<void> {
  const listeners = new Set<() => void>();
  const listing = createCatalogListing();
  const navigation = React.createRef<ConnectionsNavigation>();

  const harness: ConnectionsHarness = {
    listing,
    records: [],
    pending: undefined,
    searches: [],
    stale: Promise.withResolvers<CatalogPage>(),
    navigation,
    emit: () => {
      listeners.forEach((listener) => listener());
    },
  };

  const gateway = createFakeElectronAPI({
    searchConnectionCatalog: async ({ query, cursor }) => {
      harness.searches.push({ query, cursor });
      if (
        query === "offline" &&
        harness.searches.filter((item) => item.query === query).length === 1
      ) {
        throw Error("network");
      }
      if (query === "slow") return harness.stale.promise;
      if (query === "absent") return { listings: [] };
      if (cursor) {
        return {
          listings: [
            listing,
            {
              ...listing,
              name: "Second",
              serverUrl: "https://second.example/mcp",
            },
          ],
        };
      }
      return { listings: [listing], nextCursor: "next" };
    },
    getConnections: async () => structuredClone(harness.records),
    onConnectionsChanged: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    saveConnection: async (input) => {
      if (harness.failSave) throw Error("Storage unavailable");
      harness.submitted = input;
      const config = connectionSaveSchema.parse(input);
      if (config.transport === "stdio") delete config.env;
      else delete config.bearerToken;
      const record: ConnectionInfo = {
        ...config,
        id: input.id ?? crypto.randomUUID(),
        enabled: false,
        allowedTools: [],
        allowedToolTitles: [],
        status: "disconnected",
        toolCount: 0,
      };
      harness.records = [
        ...harness.records.filter((item) => item.id !== record.id),
        record,
      ];
      harness.emit();
      return record;
    },
    connectConnection: async () => {
      const first = harness.records[0];
      if (!first || !harness.pending) {
        throw new Error("Missing connection or pending resolver");
      }
      first.status = "connecting";
      harness.emit();
      return harness.pending.promise;
    },
    setConnectionEnabled: async (_id, enabled) => {
      const first = harness.records[0];
      if (!first) throw new Error("Missing connection");
      first.enabled = enabled;
      if (!enabled) {
        first.status = "disconnected";
        harness.pending?.resolve({
          success: false,
          error: "Connection cancelled",
        });
      }
      harness.emit();
      return { success: true };
    },
    resetConnectionApprovals: async (id) => {
      const record = harness.records.find((item) => item.id === id);
      if (!record) throw new Error("Missing connection");
      record.allowedTools = [];
      record.allowedToolTitles = [];
      harness.emit();
      return { success: true };
    },
    removeConnection: async () => {
      harness.records = [];
      harness.emit();
      return { success: true };
    },
  });

  const root = createRoot(mustElement("root"));
  try {
    await act(async () =>
      root.render(
        React.createElement(ConnectionsSection, {
          ref: navigation,
          service: new ConnectionManagementService(gateway),
        }),
      ),
    );
    await fn(harness);
  } finally {
    await act(async () => root.unmount());
  }
  check(listeners.size === 0, "Settings leaked a connection subscription");
}

function selectControl(label: string) {
  const field = [...document.querySelectorAll("label")].find(
    (el) => el.textContent === label,
  );
  if (!field?.control) throw Error("Missing field " + label);
  return field.control;
}

const resultElement = mustElement("result");

try {
  await runScenarios([
    [
      "marketplace discovery, logo fallback, local filtering, and review back/cancel focus",
      () =>
        withConnectionsHarness(async (harness) => {
          const search = mustQuery<HTMLInputElement>('input[type="search"]');
          check(
            search && button("Add your own"),
            "Marketplace should be the first screen",
          );
          const notionListing = findListing("Notion");
          if (!notionListing || !findListing("Archive")) {
            throw new Error("Featured or live results missing");
          }
          const logo = notionListing.querySelector<HTMLImageElement>("img");
          if (!logo || !logo.src.includes("makenotion")) {
            throw new Error("Missing bundled service logo");
          }
          await act(async () => logo.dispatchEvent(new Event("error")));
          check(
            mustListing("Notion").querySelector(
              "svg.connection-logo, .connection-logo svg",
            ),
            "Broken logo had no fallback",
          );
          await change(search, "notion");
          check(
            harness.searches.length === 1 && !findListing("Archive"),
            "Local filtering sent keystrokes or kept unrelated results",
          );
          mustListing("Notion").focus();
          await act(async () => mustListing("Notion").click());
          check(
            harness.records.length === 0 &&
              document.querySelector(".connection-review bdi")?.textContent ===
                "https://mcp.notion.com/mcp" &&
              !document.querySelector(
                'input[placeholder="https://service.example/mcp"]',
              ),
            "Listing should prefill the endpoint without saving",
          );
          await act(async () => mustButton("Cancel").click());
          check(
            search.value === "notion" &&
              document.activeElement === findListing("Notion"),
            "Cancel lost search or focus",
          );
          await act(async () => mustListing("Notion").click());
          await act(async () =>
            check(
              harness.navigation.current?.back(),
              "Back ignored the open editor",
            ),
          );
          check(
            search.value === "notion" &&
              document.activeElement === findListing("Notion"),
            "Back lost search or focus",
          );
          check(
            !harness.navigation.current?.back(),
            "Back trapped the marketplace page",
          );
        }),
    ],
    [
      "catalog search loading, stale-response guard, error retry, pagination, and catalog save/remove",
      () =>
        withConnectionsHarness(async (harness) => {
          const search = mustQuery<HTMLInputElement>('input[type="search"]');
          await submitSearch(search, "slow");
          check(
            document.body.textContent.includes("Loading services"),
            "Missing loading status",
          );
          await submitSearch(search, "absent");
          await act(async () =>
            harness.stale.resolve({ listings: [harness.listing] }),
          );
          check(
            !findListing("Archive") &&
              document.body.textContent.includes("No compatible"),
            "Stale result replaced empty search",
          );
          await submitSearch(search, "offline");
          check(
            button("Try again") && button("Add your own"),
            "Failure blocked retry or custom setup",
          );
          await act(async () => mustButton("Try again").click());
          await act(async () => mustButton("Load more").click());
          check(
            harness.searches.at(-1)?.cursor === "next" &&
              findListing("Second") &&
              document.querySelectorAll(".marketplace-item").length === 2,
            "Pagination lost or duplicated listings",
          );
          await act(async () => mustListing("Archive").click());
          await act(async () => mustButton("Save connection").click());
          check(
            harness.records[0]?.transport === "streamable-http" &&
              harness.records[0].serverUrl === harness.listing.serverUrl &&
              harness.records[0]?.origin?.serverName ===
                harness.listing.origin?.serverName &&
              !harness.records[0].enabled &&
              harness.records[0].status === "disconnected",
            "Unexpected catalog connection or permission",
          );
          await act(async () => mustButton("Add connection").click());
          check(
            findListing("Archive")?.disabled,
            "Saved service was not marked",
          );
          await act(async () => mustButton("My connections (1)").click());
          await act(async () => mustButton("Remove").click());
          await act(async () => mustButton("Confirm remove").click());
          check(
            harness.records.length === 0 && !document.querySelector("article"),
            "Removed catalog connection stayed visible",
          );
        }),
    ],
    [
      "custom stdio setup validates, preserves edits on failure, and never echoes saved secrets",
      () =>
        withConnectionsHarness(async (harness) => {
          await act(async () => mustButton("Add your own").click());
          const form = mustQuery<HTMLFormElement>(".connection-editor");
          await change(
            mustQuery<HTMLInputElement>("input", form),
            "Local docs",
          );
          const transport = selectControl("Connect to");
          await chooseOption(transport, "A program on this computer");
          check(
            !form.querySelector('input[type="url"]') &&
              !form.textContent.includes("Sign-in method"),
            "Local setup asked for a URL or HTTP credentials",
          );
          await change(
            mustQuery<HTMLInputElement>('[name="command"]', form),
            "node",
          );
          const args = mustQuery<HTMLTextAreaElement>('[name="args"]', form);
          await change(args, "/path with spaces/server.js\n--local");
          await act(async () =>
            mustQuery<HTMLElement>("summary", form).click(),
          );
          const env = mustQuery<HTMLTextAreaElement>(
            '[name="environment"]',
            form,
          );
          await change(env, "MISSING_EQUALS");
          await act(async () => mustButton("Save connection").click());
          check(
            form.querySelector('[role="alert"]') && !harness.submitted,
            "Invalid environment accepted",
          );
          await change(env, "API_KEY=private=value");
          harness.failSave = true;
          await act(async () => mustButton("Save connection").click());
          check(
            form.textContent.includes("Could not save") &&
              args.value.includes("spaces") &&
              env.value === "API_KEY=private=value",
            "Save error discarded the draft",
          );
          const root = mustElement("root");
          for (const width of [320, 720]) {
            root.style.width = width + "px";
            check(
              root.scrollWidth <= width,
              "Local form overflows at " + width,
            );
          }
          root.style.width = "360px";
          harness.failSave = false;
          await act(async () => mustButton("Save connection").click());
          const saved = harness.submitted;
          check(
            saved?.transport === "stdio" &&
              saved.command === "node" &&
              saved.args?.length === 2 &&
              saved.args[0] === "/path with spaces/server.js" &&
              saved.env?.API_KEY === "private=value" &&
              !("serverUrl" in saved),
            "Lost the command or sent URL configuration",
          );
          const row = mustQuery("article");
          check(
            row.textContent.includes("Runs on this computer") &&
              document.activeElement === row &&
              mustQuery<HTMLButtonElement>('[role="switch"]', row).disabled &&
              button("Connect"),
            "Local connection should wait for review and connection before granting access",
          );
          await act(async () => mustButton("Edit").click());
          check(
            mustQuery<HTMLTextAreaElement>('[name="environment"]').value ===
              "" &&
              mustQuery<HTMLTextAreaElement>('[name="args"]').value ===
                args.value,
            "Reopening the editor revealed a secret or lost arguments",
          );
          await act(async () => mustButton("Cancel").click());
          await act(async () => mustButton("Add connection").click());
          check(
            findListing("Archive"),
            "Local command broke marketplace URL matching",
          );
        }),
    ],
    [
      "changing transports clears credentials before switching back to HTTP",
      () =>
        withConnectionsHarness(async (harness) => {
          await act(async () => mustButton("Add your own").click());
          const form = mustQuery<HTMLFormElement>(".connection-editor");
          await change(mustQuery<HTMLInputElement>("input", form), "Events");
          await chooseOption(selectControl("Sign-in method"), "Access token");
          await change(
            mustQuery<HTMLInputElement>('input[type="password"]'),
            "draft",
          );
          await chooseOption(
            selectControl("Connect to"),
            "A program on this computer",
          );
          await chooseOption(selectControl("Connect to"), "A web address");
          check(
            mustQuery<HTMLInputElement>('input[type="password"]').value === "",
            "Token survived a transport change",
          );
          await chooseOption(
            selectControl("Sign-in method"),
            "No sign-in needed",
          );
          await change(
            mustQuery<HTMLInputElement>('input[type="url"]'),
            "https://events.example/mcp",
          );
          await act(async () => mustButton("Save connection").click());
          check(
            harness.submitted?.transport === "streamable-http" &&
              harness.submitted.authentication.type === "none" &&
              !("command" in harness.submitted),
            "Local command fields leaked into HTTP settings",
          );
        }),
    ],
    [
      "custom URL auth token reset, explicit agent access, cancellable login, approvals reset, compact layout, removal, and subscription cleanup",
      () =>
        withConnectionsHarness(async (harness) => {
          await act(async () => mustButton("Add your own").click());
          const form = mustQuery<HTMLFormElement>(".connection-editor");
          const authentication = selectControl("Sign-in method");
          await chooseOption(authentication, "Access token");
          await change(
            mustQuery<HTMLInputElement>('input[type="password"]', form),
            "local-draft",
          );
          await chooseOption(authentication, "Sign in with your browser");
          await chooseOption(authentication, "Access token");
          check(
            mustQuery<HTMLInputElement>('input[type="password"]', form)
              .value === "",
            "Switching auth retained a token",
          );
          await chooseOption(authentication, "Sign in with your browser");
          await change(mustQuery<HTMLInputElement>("input", form), "Workspace");
          await change(
            mustQuery<HTMLInputElement>('input[type="url"]', form),
            "https://example.test/mcp",
          );
          await act(async () =>
            form.dispatchEvent(
              new Event("submit", { bubbles: true, cancelable: true }),
            ),
          );
          check(
            harness.records.length === 1 &&
              harness.records[0]?.enabled === false,
            "Saving implicitly granted agent access",
          );
          check(
            mustQuery("article").textContent.includes("Not connected"),
            "Saving fabricated connected status",
          );
          harness.pending = Promise.withResolvers<OperationResult>();
          await act(async () => mustButton("Connect").click());
          check(
            button("Cancel") &&
              document.body.textContent.includes("Connecting…"),
            "Actual pending login missing cancellation",
          );
          await act(async () => mustButton("Cancel").click());
          check(
            harness.records[0]?.status === "disconnected",
            "Cancelled login remained connected",
          );
          const saved = harness.records[0];
          if (!saved) throw new Error("Missing saved connection");
          await act(async () => {
            saved.status = "needs_auth";
            harness.emit();
          });
          check(
            button("Sign in"),
            "Expired browser sign-in has no sign-in action",
          );
          await act(async () => {
            saved.status = "connected";
            saved.toolCount = 4;
            saved.skillCount = 1;
            harness.emit();
          });
          check(
            document.body.textContent.includes("4 tools") &&
              document.body.textContent.includes("1 skill ·") &&
              document.body.textContent.includes("Turned off"),
            "Connectivity and permission not separated",
          );
          await act(async () =>
            mustQuery<HTMLElement>(
              '[aria-label="Let Lumen use Workspace"]',
            ).click(),
          );
          check(
            harness.records[0]?.enabled &&
              document.body.textContent.includes("Lumen can use it"),
            "Agent switch did not persist access",
          );
          const root = mustElement("root");
          const status = mustQuery(".connection-status");
          for (const [count, text] of [
            [0, "0 skills"],
            [null, "Couldn’t load skills"],
            [12, "12 skills"],
          ] as const) {
            await act(async () => {
              const first = harness.records[0];
              if (!first) throw new Error("Missing saved connection");
              first.skillCount = count;
              harness.emit();
            });
            check(status.textContent.includes(text), "Incorrect skill status");
            for (const width of [320, 720]) {
              root.style.width = width + "px";
              check(
                root.scrollWidth <= width,
                "Skill status overflows at " + width,
              );
            }
          }
          root.style.width = "360px";
          check(
            !button("Ask every time"),
            "Offered to reset approvals before any were given",
          );
          await act(async () => {
            const first = harness.records[0];
            if (!first) throw new Error("Missing saved connection");
            first.allowedTools = ["create_issue", "add_comment"];
            first.allowedToolTitles = ["Create issue", "Add comment"];
            harness.emit();
          });
          check(
            mustQuery(".connection-approvals").textContent.includes(
              "Create issue, Add comment",
            ),
            "Always-allowed tools are not listed",
          );
          await act(async () => mustButton("Ask every time").click());
          check(
            harness.records[0]?.allowedTools.length === 0 &&
              !document.querySelector(".connection-approvals") &&
              document.activeElement === document.querySelector("article"),
            "Resetting approvals did not apply or lost focus",
          );
          const row = mustQuery("article").getBoundingClientRect();
          check(
            row.width <= 360 &&
              document.documentElement.scrollWidth <= innerWidth,
            "Connection row overflows compact settings",
          );
          await act(async () => mustButton("Remove").click());
          check(harness.records.length === 1, "Remove skipped confirmation");
          await act(async () => mustButton("Confirm remove").click());
          check(
            !document.querySelector("article"),
            "Removed connection stayed visible",
          );
        }),
    ],
  ]);
  resultElement.textContent =
    "PASS: featured and live marketplace search, pagination, retry, stale requests, permission boundaries, custom connection form, actual status, cancellable login, explicit agent access, approval reset, compact layout, removal and cleanup";
} catch (error) {
  resultElement.textContent = `FAIL: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`;
}
