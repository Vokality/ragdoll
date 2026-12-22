import { expect, test } from "bun:test";
import type { AppContext, AppToolCall } from "../../shared/conversation-app";
import { AppBridge, type OutgoingAppMessage } from "./app-bridge";

function setup() {
  const sent: OutgoingAppMessage[] = [];
  const calls: AppToolCall[] = [];
  const heights: number[] = [];
  const drafts: string[] = [];
  const contexts: AppContext[] = [];
  const bridge = new AppBridge(
    {
      origin: "lumen-app://one",
      connectionName: "Maps",
      tool: { name: "show_map" },
      arguments: { city: "Lisbon" },
      result: { content: [] },
      prefersBorder: true,
    },
    { locale: "en-GB", timeZone: "Europe/Lisbon", width: 400, maxHeight: 600 },
    {
      send: (message) => sent.push(message),
      resize: (height) => heights.push(height),
      callTool: async (call) => {
        if (call.name === "blocked") throw new Error("Not allowed");
        calls.push(call);
        return { content: [] };
      },
      readResource: async (uri) => ({ contents: [{ uri }] }),
      openLink: async () => {},
      draft: (text) => drafts.push(text),
      updateContext: async (context) => void contexts.push(context),
    },
  );
  const request = async (method: string, params?: unknown) => {
    await bridge.receive({ jsonrpc: "2.0", id: 7, method, params });
    return sent.at(-1);
  };
  const notify = (method: string, params?: unknown) =>
    bridge.receive({ jsonrpc: "2.0", method, params });
  return { bridge, sent, calls, heights, drafts, contexts, request, notify };
}

test("introduces itself, then sends the call once the app is ready", async () => {
  const { sent, request, notify } = setup();
  expect(
    await request("ui/initialize", { appCapabilities: {} }),
  ).toMatchObject({
    id: 7,
    result: {
      protocolVersion: "2026-01-26",
      hostInfo: { name: "Lumen" },
      hostContext: { displayMode: "inline", locale: "en-GB" },
    },
  });
  expect(sent).toHaveLength(1);
  await notify("ui/notifications/initialized");
  await notify("ui/notifications/initialized");
  expect(sent.slice(1)).toEqual([
    {
      jsonrpc: "2.0",
      method: "ui/notifications/tool-input",
      params: { arguments: { city: "Lisbon" } },
    },
    {
      jsonrpc: "2.0",
      method: "ui/notifications/tool-result",
      params: { content: [] },
    },
  ]);
});

test("answers requests and passes on the reason for a refusal", async () => {
  const { calls, heights, drafts, contexts, request, notify } = setup();
  expect(await request("tools/call", { name: "zoom" })).toMatchObject({
    result: { content: [] },
  });
  expect(calls).toEqual([{ name: "zoom", arguments: {} }]);
  expect(await request("tools/call", { name: "blocked" })).toMatchObject({
    error: { code: -32000, message: "Not allowed" },
  });
  expect(await request("tools/call", {})).toMatchObject({
    error: { code: -32602 },
  });
  expect(
    await request("ui/open-link", { url: "file:///etc/passwd" }),
  ).toMatchObject({ error: { code: -32602 } });
  expect(
    await request("ui/open-link", { url: "https://example.com/" }),
  ).toMatchObject({ result: {} });
  await request("ui/message", {
    role: "user",
    content: { type: "text", text: "Plan a route" },
  });
  expect(drafts).toEqual(["Plan a route"]);
  await request("ui/update-model-context", {
    structuredContent: { zoom: 2 },
    extra: true,
  });
  expect(contexts).toEqual([{ structuredContent: { zoom: 2 } }]);
  expect(
    await request("ui/request-display-mode", { mode: "fullscreen" }),
  ).toMatchObject({ result: { mode: "inline" } });
  expect(await request("sampling/createMessage")).toMatchObject({
    error: { code: -32601 },
  });
  await notify("ui/notifications/size-changed", { width: 1, height: 320 });
  await notify("ui/notifications/size-changed", { height: "tall" });
  expect(heights).toEqual([320]);
});

test("ignores other messages and closes only an app that started", async () => {
  const { bridge, sent, notify } = setup();
  await bridge.receive("hello");
  await bridge.receive({ type: "resize", height: 10 });
  bridge.close("Removed");
  expect(sent).toEqual([]);
  await notify("ui/notifications/initialized");
  bridge.close("Removed");
  expect(sent.at(-1)).toMatchObject({
    method: "ui/resource-teardown",
    params: { reason: "Removed" },
  });
});
