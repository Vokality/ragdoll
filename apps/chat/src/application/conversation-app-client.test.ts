import { expect, test } from "bun:test";
import type { ConversationAppState } from "../../shared/conversation-app";
import { ConversationAppClient } from "./conversation-app-client";

const unavailable: ConversationAppState = {
  status: "unavailable",
  reason: "Maps isn’t connected.",
  canRetry: false,
};
const ready: ConversationAppState = {
  status: "ready",
  app: {
    origin: "lumen-app://map",
    connectionName: "Maps",
    tool: { name: "show_map" },
    arguments: {},
    result: { content: [] },
    prefersBorder: true,
  },
};

function setup(states: Promise<ConversationAppState>[]) {
  let connectionsChanged: (() => void) | null = null;
  let opened = 0;
  const unexpected = async () => {
    throw new Error("Unexpected call");
  };
  const apps = new ConversationAppClient({
    openConversationApp: () => {
      opened += 1;
      return states.shift() ?? unexpected();
    },
    onConnectionsChanged: (listener) => {
      connectionsChanged = listener;
      return () => {
        connectionsChanged = null;
      };
    },
    callAppTool: unexpected,
    readAppResource: unexpected,
    updateAppContext: unexpected,
    openExternal: unexpected,
  });
  return {
    apps,
    reconnect: () => connectionsChanged?.(),
    isListening: () => connectionsChanged !== null,
    getOpened: () => opened,
  };
}

test("opens an app once its connection returns, then leaves it running", async () => {
  const { apps, reconnect, isListening, getOpened } = setup([
    Promise.resolve(unavailable),
    Promise.resolve(ready),
  ]);
  const stop = apps.subscribe("map", () => {});
  expect(apps.getSnapshot("map")).toEqual({ status: "waiting" });
  await Bun.sleep(0);
  expect(apps.getSnapshot("map")).toEqual(unavailable);
  reconnect();
  await Bun.sleep(0);
  expect(apps.getSnapshot("map")).toBe(ready);
  reconnect();
  expect(getOpened()).toBe(2);
  stop();
  expect(isListening()).toBe(false);
  expect(apps.getSnapshot("map")).toEqual({ status: "waiting" });
});

test("ignores an earlier attempt that finishes after the app opened", async () => {
  const slow = Promise.withResolvers<ConversationAppState>();
  const { apps } = setup([slow.promise, Promise.resolve(ready)]);
  let changes = 0;
  apps.subscribe("map", () => (changes += 1));
  await apps.retry("map");
  slow.reject(new Error("Timed out"));
  await Bun.sleep(0);
  expect(apps.getSnapshot("map")).toBe(ready);
  expect(changes).toBe(1);
});
