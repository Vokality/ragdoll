import { readableEncryption } from "../test-support/readable-encryption.js";
import { expect, test } from "bun:test";
import type { CallToolResult, Tool } from "@modelcontextprotocol/client";
import type { ConnectionRecord } from "../../shared/connections.js";
import { ConnectionCredentialRepository } from "../infrastructure/connection-credential-repository.js";
import { createInMemoryStorageRepository } from "../test-support/in-memory-storage-repository.js";
import { ConnectionService } from "./connection-service.js";
import { ConnectionToolService } from "./connection-tool-service.js";
import { ConversationAppService } from "./conversation-app-service.js";
import { ToolHistoryService } from "./tool-history-service.js";

const uri = "ui://map/view";
const inputSchema = { type: "object" as const };
const readOnly = { readOnlyHint: true };
const serverTools: Tool[] = [
  {
    name: "show_map",
    title: "Show map",
    inputSchema,
    annotations: readOnly,
    _meta: { ui: { resourceUri: uri } },
  },
  {
    name: "show_route",
    title: "",
    inputSchema,
    annotations: readOnly,
    _meta: { ui: { resourceUri: uri } },
  },
  {
    name: "zoom",
    inputSchema,
    annotations: readOnly,
    _meta: { ui: { visibility: ["app"] } },
  },
  { name: "save_pin", title: "Save pin", inputSchema },
  {
    name: "secret",
    inputSchema,
    annotations: readOnly,
    _meta: { ui: { visibility: ["model"] } },
  },
];

async function setup(answer?: CallToolResult) {
  const connection: ConnectionRecord = {
    id: crypto.randomUUID(),
    name: "Maps",
    enabled: true,
    allowedTools: [],
    transport: "streamable-http",
    serverUrl: "https://maps.example/mcp",
    authentication: { type: "none" },
  };
  const storage = createInMemoryStorageRepository({
    connections: [connection],
  });
  const sent: string[] = [];
  let reads = 0;
  const connections = new ConnectionService(
    storage,
    new ConnectionCredentialRepository(storage, readableEncryption),
    {
      connect: async () => ({
        tools: serverTools,
        check: (_name, args) => args,
        call: async (name) => {
          sent.push(name);
          if (answer) return answer;
          return {
            content: [{ type: "text", text: `${name} done` }],
            structuredContent: { private: "for the app" },
          };
        },
        readResource: async (requested) => {
          reads += 1;
          return {
            contents: [
              {
                uri: requested,
                mimeType: "text/html;profile=mcp-app",
                text: "<p>Map</p>",
              },
            ],
          };
        },
        close: async () => {},
      }),
    },
    () => {},
  );
  await connections.initialize();
  await connections.connect(connection.id);
  const apps = new ConversationAppService(
    storage,
    connections,
    (id) => `lumen-app://${id}`,
    { debug() {}, info() {}, warn() {}, error() {} },
  );
  const tools = new ConnectionToolService(
    {
      getTools: () => [],
      getToolsForExtension: () => [],
      executeTool: async () => ({ success: false, error: "unknown" }),
    },
    connections,
  );
  const call = (toolName: string) =>
    tools.executeTool("lumen_call_connection_tool", {
      connectionId: connection.id,
      toolName,
      arguments: { city: "Lisbon" },
    });
  const showApp = async () => {
    const outcome = await call("show_map");
    if (outcome.status === "input-required") throw new Error("Unexpected");
    const history = new ToolHistoryService(storage);
    const executionId = await history.start(
      { id: "call", name: "lumen_call_connection_tool", arguments: "{}" },
      { type: "user" },
    );
    await history.complete(executionId, outcome);
    const view = storage.snapshot().conversation.at(-1);
    if (!view) throw new Error("Missing view");
    return { outcome, id: view.id };
  };
  return {
    connection,
    connections,
    storage,
    sent,
    apps,
    call,
    showApp,
    getReads: () => reads,
  };
}

test("a tool with an app opens it and keeps the app's data from the model", async () => {
  const { apps, connections, connection, showApp, getReads } = await setup();
  const { outcome, id } = await showApp();
  expect(outcome.data).toEqual({
    content: [{ type: "text", text: "show_map done" }],
  });
  const opened = await apps.open(id);
  expect(opened).toMatchObject({
    status: "ready",
    app: {
      origin: `lumen-app://${id}`,
      connectionName: "Maps",
      tool: { name: "show_map" },
      arguments: { city: "Lisbon" },
      result: { structuredContent: { private: "for the app" } },
      prefersBorder: true,
    },
  });
  await apps.open(id);
  expect(getReads()).toBe(1);
  expect(apps.getDocument(id)?.html).toBe("<p>Map</p>");
  expect(connections.tools(connection.id).map(({ name }) => name)).toEqual([
    "show_map",
    "show_route",
    "save_pin",
    "secret",
  ]);
  expect(connections.list()[0]?.toolCount).toBe(4);
});

test("leaves pictures and files out of what the model reads", async () => {
  const { call } = await setup({
    content: [
      { type: "text", text: "Here is the map" },
      { type: "image", mimeType: "image/png", data: "A".repeat(1_000) },
      {
        type: "resource",
        resource: { uri: "file:///map.pdf", blob: "A".repeat(1_000) },
      },
    ],
  });
  expect(await call("show_map")).toHaveProperty("data", {
    content: [
      { type: "text", text: "Here is the map" },
      { type: "image", mimeType: "image/png", note: "Not readable here" },
      { type: "resource", uri: "file:///map.pdf", note: "Not readable here" },
    ],
  });
});

test("does not save an app result that is too large to keep", async () => {
  const { call } = await setup({
    content: [{ type: "text", text: "Every street" }],
    structuredContent: { streets: "x".repeat(1_000_001) },
  });
  const result = await call("show_map");
  expect(result).toMatchObject({
    success: true,
    data: {
      content: [{ text: "Every street" }],
      note: expect.stringContaining("too large"),
    },
  });
  expect(JSON.stringify(result).length).toBeLessThan(1_000);
});

test("names an app after its tool when the server gives no title", async () => {
  const { call } = await setup();
  expect(await call("show_route")).toMatchObject({
    success: true,
    view: { label: "Show route" },
  });
});

test("an app calls only its own tools and asks before changing something", async () => {
  const { apps, connections, sent, call, showApp } = await setup();
  const { id } = await showApp();
  sent.length = 0;
  const run = (name: string, approval?: "once" | "always") =>
    apps.callTool(id, { name, arguments: { pin: "Home" } }, approval);
  expect(await run("zoom")).toMatchObject({ status: "completed" });
  expect(await run("secret")).toMatchObject({ status: "failed" });
  expect(await run("missing")).toMatchObject({ status: "failed" });
  expect(await call("zoom")).toMatchObject({ success: false });
  expect(await run("save_pin")).toEqual({
    status: "approval-required",
    request: {
      kind: "approval",
      message: "Allow Maps to run “Save pin”?",
      details: [{ label: "Pin", value: "Home" }],
      canRemember: true,
    },
  });
  expect(sent).toEqual(["zoom"]);
  expect(await run("save_pin", "once")).toMatchObject({ status: "completed" });
  expect(await run("save_pin")).toMatchObject({ status: "approval-required" });
  await run("save_pin", "always");
  expect(await run("save_pin")).toMatchObject({ status: "completed" });
  expect(connections.list()[0]?.allowedTools).toEqual(["save_pin"]);
});

test("explains why an app cannot open and recovers once connected", async () => {
  const { apps, connections, connection, showApp } = await setup();
  const { id } = await showApp();
  await connections.setEnabled(connection.id, false);
  expect(await apps.open(id)).toEqual({
    status: "unavailable",
    reason: "Maps isn’t connected. Connect it in Settings to use this again.",
    canRetry: false,
  });
  await connections.setEnabled(connection.id, true);
  expect(await apps.open(id)).toMatchObject({ status: "ready" });
  await connections.remove(connection.id);
  expect(await apps.open(id)).toEqual({
    status: "unavailable",
    reason: "The connection it came from was removed.",
    canRetry: false,
  });
  expect(await apps.open(crypto.randomUUID())).toMatchObject({
    status: "unavailable",
    canRetry: true,
  });
});

test("tells the model only the latest state of apps still on screen", async () => {
  const { apps, showApp } = await setup();
  const { id } = await showApp();
  await apps.updateContext(id, { structuredContent: { zoom: 1 } });
  expect(apps.getContexts()).toEqual([]);
  await apps.open(id);
  await apps.updateContext(id, { structuredContent: { zoom: 1 } });
  await apps.updateContext(id, { structuredContent: { zoom: 2 } });
  expect(apps.getContexts()).toEqual([
    {
      label: "App in the conversation: Show map",
      json: '{"structuredContent":{"zoom":2}}',
    },
  ]);
  apps.retain([]);
  expect(apps.getContexts()).toEqual([]);
  expect(apps.getDocument(id)).toBeUndefined();
});
