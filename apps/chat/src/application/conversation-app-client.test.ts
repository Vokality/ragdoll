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

test("opens an app once its connection returns, leaves it running while connected, and unmounts if disconnected", async () => {
  const { apps, reconnect, isListening, getOpened } = setup([
    Promise.resolve(unavailable),
    Promise.resolve(ready),
    Promise.resolve({ ...ready, app: { ...ready.app } }),
    Promise.resolve(unavailable),
  ]);
  let changes = 0;
  const stop = apps.subscribe("map", () => {
    changes += 1;
  });
  expect(apps.getSnapshot("map")).toEqual({ status: "waiting" });
  await Bun.sleep(0);
  expect(apps.getSnapshot("map")).toEqual(unavailable);
  reconnect();
  await Bun.sleep(0);
  expect(apps.getSnapshot("map")).toBe(ready);
  const readyChanges = changes;
  reconnect();
  await Bun.sleep(0);
  // Same ready origin stays referentially identical so the running iframe is not restarted.
  expect(apps.getSnapshot("map")).toBe(ready);
  expect(changes).toBe(readyChanges);
  expect(getOpened()).toBe(3);
  reconnect();
  await Bun.sleep(0);
  // Disconnecting tears down the ready app instead of leaving a stale iframe mounted.
  expect(apps.getSnapshot("map")).toEqual(unavailable);
  stop();
  expect(isListening()).toBe(false);
  expect(apps.getSnapshot("map")).toEqual({ status: "waiting" });
});

test("ignores an earlier attempt that finishes after a newer retry", async () => {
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

test("ignores a slower unavailable attempt that finishes after a newer unavailable retry", async () => {
  const older = Promise.withResolvers<ConversationAppState>();
  const newer: ConversationAppState = {
    status: "unavailable",
    reason: "Newest failure",
    canRetry: true,
  };
  const { apps } = setup([older.promise, Promise.resolve(newer)]);
  apps.subscribe("map", () => {});
  await apps.retry("map");
  older.resolve(unavailable);
  await Bun.sleep(0);
  expect(apps.getSnapshot("map")).toEqual(newer);
});
