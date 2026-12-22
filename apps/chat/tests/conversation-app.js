import React from "react";
import { createRoot } from "react-dom/client";
import { ConversationAppClient } from "../src/application/conversation-app-client.ts";
import { ConversationBubbles } from "../src/components/conversation-bubbles.tsx";
import "../src/styles/global.css";

const ready = (id, prefersBorder = true) => ({
  status: "ready",
  app: {
    origin: `lumen-app://${id}`,
    connectionName: "Atlas",
    tool: { name: "show_map", inputSchema: { type: "object" } },
    arguments: { city: "Lisbon" },
    result: { content: [{ type: "text", text: "Lisbon map" }] },
    prefersBorder,
  },
});
const states = {
  map: ready("map"),
  other: ready("other", false),
  broken: {
    status: "unavailable",
    reason: "It couldn’t be loaded from its server.",
    canRetry: true,
  },
};
let connectionsChanged = () => {};
const log = { calls: [], links: [], drafts: [], contexts: [] };
const apps = new ConversationAppClient({
  openConversationApp: async (id) => states[id],
  callAppTool: async (id, call, approval) => {
    log.calls.push({ id, call, approval });
    if (call.name === "save_pin" && !approval)
      return {
        status: "approval-required",
        request: {
          kind: "approval",
          message: "Allow Atlas to run “Save pin”?",
          details: [{ label: "pin", value: call.arguments.pin }],
          canRemember: true,
        },
      };
    return {
      status: "completed",
      result: { content: [{ type: "text", text: `${call.name} done` }] },
    };
  },
  readAppResource: async (_id, uri) => ({ contents: [{ uri, text: "Hi" }] }),
  updateAppContext: async (id, context) => {
    log.contexts.push({ id, context });
  },
  onConnectionsChanged: (listener) => {
    connectionsChanged = listener;
    return () => {};
  },
  openExternal: async (url) => {
    log.links.push(url);
    return { success: true };
  },
});
const view = (id, label) => ({ kind: "view", type: "app", id, label });
const root = createRoot(document.getElementById("root"));
const props = {
  apps,
  isStreaming: false,
  panels: null,
  loadPreview: async () => null,
  onAnswer: async () => {},
  onAnswered: () => {},
  onDraft: (text) => {
    if (log.drafts.length) return false;
    log.drafts.push(text);
    return true;
  },
};
const show = (...items) =>
  root.render(React.createElement(ConversationBubbles, { ...props, items }));

window.fixture = {
  log,
  states,
  ready,
  connectionsChanged: () => connectionsChanged(),
  showMap: () =>
    show(
      { id: "u1", role: "user", content: "Show me Lisbon" },
      view("map", "City map"),
    ),
  showBoth: () => show(view("map", "City map"), view("other", "Weather")),
  showBroken: () => show(view("broken", "Trip plan")),
  clear: () => show(),
};
