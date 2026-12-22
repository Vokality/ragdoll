import { chooseOption } from "./select-helpers.js";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { ConnectionsSection } from "../src/components/connections-section.tsx";
import { ConnectionManagementService } from "../src/application/connection-management-service.ts";
import "../src/styles/global.css";
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const listeners = new Set();
let records = [];
let pending;
const emit = () => listeners.forEach((listener) => listener());
const searches = [];
const listing = {
  name: "Archive",
  description: "Search archives",
  serverUrl: "https://archive.example/mcp",
  authentication: { type: "oauth" },
  origin: { registry: "github", serverName: "org.example/archive" },
};
const stale = Promise.withResolvers();
const gateway = {
  searchConnectionCatalog: async ({ query, cursor }) => {
    searches.push({ query, cursor });
    if (
      query === "offline" &&
      searches.filter((item) => item.query === query).length === 1
    )
      throw Error("network");
    if (query === "slow") return stale.promise;
    if (query === "absent") return { listings: [] };
    if (cursor)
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
    return { listings: [listing], nextCursor: "next" };
  },
  getConnections: async () => structuredClone(records),
  onConnectionsChanged: (listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  saveConnection: async (input) => {
    const record = {
      id: crypto.randomUUID(),
      name: input.name,
      serverUrl: input.serverUrl,
      authentication: input.authentication,
      origin: input.origin,
      enabled: false,
      allowedTools: [],
      allowedToolTitles: [],
      status: "disconnected",
      toolCount: 0,
    };
    records.push(record);
    emit();
    return record;
  },
  connectConnection: async (_id) => {
    records[0].status = "connecting";
    emit();
    return pending.promise;
  },
  disconnectConnection: async () => {
    records[0].status = "disconnected";
    records[0].enabled = false;
    pending.resolve({ success: false, error: "Connection cancelled" });
    emit();
    return { success: true };
  },
  setConnectionEnabled: async (_id, enabled) => {
    records[0].enabled = enabled;
    emit();
    return { success: true };
  },
  resetConnectionApprovals: async (id) => {
    Object.assign(
      records.find((record) => record.id === id),
      { allowedTools: [], allowedToolTitles: [] },
    );
    emit();
    return { success: true };
  },
  removeConnection: async () => {
    records = [];
    emit();
    return { success: true };
  },
};
const root = createRoot(document.getElementById("root"));
const check = (value, message) => {
  if (!value) throw new Error(message);
};
const button = (label) =>
  [...document.querySelectorAll("button")].find(
    (element) => element.textContent === label,
  );
const change = async (element, value) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    ).set.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
const navigation = React.createRef();
try {
  await act(async () =>
    root.render(
      React.createElement(ConnectionsSection, {
        ref: navigation,
        service: new ConnectionManagementService(gateway),
      }),
    ),
  );
  const search = document.querySelector('input[type="search"]');
  check(
    search && button("Custom URL"),
    "Marketplace should be the first screen",
  );
  const submitSearch = async (text) => {
    await change(search, text);
    await act(async () => button("Search").click());
  };
  const findListing = (name) =>
    [...document.querySelectorAll(".marketplace-item")].find(
      (el) => el.querySelector("strong").textContent === name,
    );
  check(
    findListing("Notion") && findListing("Archive"),
    "Featured or live results missing",
  );
  const logo = findListing("Notion").querySelector("img");
  check(
    logo && logo.src.includes("makenotion"),
    "Missing bundled service logo",
  );
  await act(async () => logo.dispatchEvent(new Event("error")));
  check(
    findListing("Notion").querySelector(
      "svg.connection-logo, .connection-logo svg",
    ),
    "Broken logo had no fallback",
  );
  await change(search, "notion");
  check(
    searches.length === 1 && !findListing("Archive"),
    "Local filtering sent keystrokes or kept unrelated results",
  );
  findListing("Notion").focus();
  await act(async () => findListing("Notion").click());
  check(
    records.length === 0 &&
      document.querySelector(".connection-review bdi").textContent ===
        "https://mcp.notion.com/mcp" &&
      !document.querySelector(
        'input[placeholder="https://service.example/mcp"]',
      ),
    "Listing should prefill the endpoint without saving",
  );
  await act(async () => button("Cancel").click());
  check(
    search.value === "notion" &&
      document.activeElement === findListing("Notion"),
    "Cancel lost search or focus",
  );
  await act(async () => findListing("Notion").click());
  await act(async () =>
    check(navigation.current.back(), "Back ignored the open editor"),
  );
  check(
    search.value === "notion" &&
      document.activeElement === findListing("Notion"),
    "Back lost search or focus",
  );
  check(!navigation.current.back(), "Back trapped the marketplace page");
  await submitSearch("slow");
  check(
    document.body.textContent.includes("Loading services"),
    "Missing loading status",
  );
  await submitSearch("absent");
  await act(async () => stale.resolve({ listings: [listing] }));
  check(
    !findListing("Archive") &&
      document.body.textContent.includes("No compatible"),
    "Stale result replaced empty search",
  );
  await submitSearch("offline");
  check(
    button("Try again") && button("Custom URL"),
    "Failure blocked retry or custom setup",
  );
  await act(async () => button("Try again").click());
  await act(async () => button("Load more").click());
  check(
    searches.at(-1).cursor === "next" &&
      findListing("Second") &&
      document.querySelectorAll(".marketplace-item").length === 2,
    "Pagination lost or duplicated listings",
  );
  await act(async () => findListing("Archive").click());
  await act(async () => button("Save connection").click());
  check(
    records[0]?.serverUrl === listing.serverUrl &&
      records[0]?.origin?.serverName === listing.origin.serverName &&
      !records[0].enabled &&
      records[0].status === "disconnected",
    "Unexpected catalog connection or permission",
  );
  await act(async () => button("Add connection").click());
  check(findListing("Archive").disabled, "Saved service was not marked");
  await act(async () => button("My connections (1)").click());
  await act(async () => button("Remove").click());
  await act(async () => button("Confirm remove").click());
  await act(async () => button("Custom URL").click());
  const form = document.querySelector(".connection-editor");
  const authentication = form.querySelector("[role=combobox]");
  await chooseOption(authentication, "Access token");
  await change(form.querySelector('input[type="password"]'), "local-draft");
  await chooseOption(authentication, "OAuth — sign in with provider");
  await chooseOption(authentication, "Access token");
  check(
    form.querySelector('input[type="password"]').value === "",
    "Switching auth retained a token",
  );
  await chooseOption(authentication, "OAuth — sign in with provider");
  await change(form.querySelector("input"), "Workspace");
  await change(
    form.querySelector('input[type="url"]'),
    "https://example.test/mcp",
  );
  await act(async () =>
    form.dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    ),
  );
  check(
    records.length === 1 && records[0].enabled === false,
    "Saving implicitly granted agent access",
  );
  check(
    document.querySelector("article").textContent.includes("Disconnected"),
    "Saving fabricated connected status",
  );
  pending = Promise.withResolvers();
  await act(async () => button("Sign in / connect").click());
  check(
    button("Cancel") && document.body.textContent.includes("Connecting…"),
    "Actual pending login missing cancellation",
  );
  await act(async () => button("Cancel").click());
  check(
    records[0].status === "disconnected",
    "Cancelled login remained connected",
  );
  await act(async () => {
    records[0].status = "connected";
    records[0].toolCount = 4;
    emit();
  });
  check(
    document.body.textContent.includes("4 tools") &&
      document.body.textContent.includes("Agent access off"),
    "Connectivity and permission not separated",
  );
  await act(async () =>
    document.querySelector('[aria-label="Allow Workspace for agent"]').click(),
  );
  check(
    records[0].enabled && document.body.textContent.includes("Agent access on"),
    "Agent switch did not persist access",
  );
  check(
    !button("Ask every time"),
    "Offered to reset approvals before any were given",
  );
  await act(async () => {
    records[0].allowedTools = ["create_issue", "add_comment"];
    records[0].allowedToolTitles = ["Create issue", "Add comment"];
    emit();
  });
  check(
    document
      .querySelector(".connection-approvals")
      .textContent.includes("Create issue, Add comment"),
    "Always-allowed tools are not listed",
  );
  await act(async () => button("Ask every time").click());
  check(
    records[0].allowedTools.length === 0 &&
      !document.querySelector(".connection-approvals") &&
      document.activeElement === document.querySelector("article"),
    "Resetting approvals did not apply or lost focus",
  );
  const row = document.querySelector("article").getBoundingClientRect();
  check(
    row.width <= 360 && document.documentElement.scrollWidth <= innerWidth,
    "Connection row overflows compact settings",
  );
  await act(async () => button("Remove").click());
  check(records.length === 1, "Remove skipped confirmation");
  await act(async () => button("Confirm remove").click());
  check(
    !document.querySelector("article"),
    "Removed connection stayed visible",
  );
  await act(async () => root.unmount());
  check(listeners.size === 0, "Settings leaked a connection subscription");
  document.getElementById("result").textContent =
    "PASS: featured and live marketplace search, pagination, retry, stale requests, permission boundaries, custom connection form, actual status, cancellable login, explicit agent access, approval reset, compact layout, removal and cleanup";
} catch (error) {
  document.getElementById("result").textContent =
    `FAIL: ${error.stack ?? error}`;
}
