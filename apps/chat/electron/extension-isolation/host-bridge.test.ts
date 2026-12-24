import { expect, it } from "bun:test";
import type {
  ConfigValues,
  DailySummary,
  ExtensionHostEnvironment,
  OAuthState,
} from "@vokality/ragdoll-extensions";
import { createHostTimersCapability } from "../services/host-timers-capability.js";
import { bridgeHost } from "./host-bridge.js";
import { hostMethods } from "./protocol.js";
import { RpcPeer, type RpcPort } from "./rpc.js";
import { createRuntimeHost } from "./runtime-host.js";

/** Two ports that deliver to each other. */
function connect(): [RpcPort, RpcPort] {
  const listeners: ((text: string) => void)[] = [];
  const port = (own: number, other: number): RpcPort => ({
    send: (text) => queueMicrotask(() => listeners[other]?.(text)),
    receive: (listener) => {
      listeners[own] = listener;
    },
  });
  return [port(0, 1), port(1, 0)];
}

it("limits how often an extension can open the browser or change its settings", async () => {
  const [appPort, extensionPort] = connect();
  const app = new RpcPeer(appPort, () => {});
  const extension = new RpcPeer(extensionPort, () => {});
  const used = { signIns: 0, signOuts: 0, settings: 0 };
  const host: ExtensionHostEnvironment = {
    capabilities: new Set(["oauth", "config"]),
    oauth: {
      getState: () => ({ status: "disconnected", isAuthenticated: false }),
      isAuthenticated: () => false,
      subscribe: () => () => {},
      startFlow: async () => {
        used.signIns += 1;
        return "https://example.com/sign-in";
      },
      getAccessToken: async () => null,
      disconnect: async () => {
        used.signOuts += 1;
      },
    },
    config: {
      getSchema: () => ({}),
      getValues: () => ({}),
      getStatus: () => ({ isConfigured: true, missingFields: [], values: {} }),
      isConfigured: () => true,
      subscribe: () => () => {},
      setValue: async () => {
        used.settings += 1;
      },
    },
  };
  bridgeHost(app, "busy", host, console);

  const often = <T>(call: () => Promise<T>) =>
    Promise.allSettled(Array.from({ length: 200 }, call));
  await often(() => extension.call(hostMethods.startSignIn, undefined));
  await often(() => extension.call(hostMethods.signOut, undefined));
  await often(() =>
    extension.call(hostMethods.setConfigValue, { key: "city", value: "Oslo" }),
  );
  expect(used.signIns).toBe(3);
  expect(used.signOuts + used.settings).toBeGreaterThanOrEqual(60);
  expect(used.signOuts + used.settings).toBeLessThan(63);
  await expect(
    extension.call(hostMethods.startSignIn, undefined),
  ).rejects.toThrow("too often");
});

/** A value the app owns, and how many follow it. */
function createSource<T>(value: T) {
  const listeners = new Set<(next: T, previous: T) => void>();
  return {
    get: () => value,
    set(next: T) {
      const previous = value;
      value = next;
      for (const listener of listeners) listener(next, previous);
    },
    subscribe(listener: (next: T, previous: T) => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    listeners: () => listeners.size,
  };
}

it("keeps settings, sign-in, topics and summaries current until the extension ends", async () => {
  const [appPort, extensionPort] = connect();
  const values = createSource<ConfigValues>({ units: "metric" });
  const signIn = createSource<OAuthState>({
    status: "disconnected",
    isAuthenticated: false,
  });
  const summaries = createSource<readonly DailySummary[]>([]);
  const news = createSource<unknown>(undefined);
  const resumed = createSource<undefined>(undefined);
  const bridge = bridgeHost(
    new RpcPeer(appPort, () => {}),
    "reader",
    {
      capabilities: new Set(["config", "oauth", "ipc", "timers"]),
      config: {
        getSchema: () => ({}),
        getValues: values.get,
        getStatus: () => ({
          isConfigured: true,
          missingFields: [],
          values: values.get(),
        }),
        isConfigured: () => true,
        subscribe: values.subscribe,
        setValue: async () => {},
      },
      oauth: {
        getState: signIn.get,
        isAuthenticated: () => signIn.get().isAuthenticated,
        subscribe: signIn.subscribe,
        startFlow: async () => "",
        getAccessToken: async () => null,
        disconnect: async () => {},
      },
      ipc: {
        publish: async () => {},
        subscribe: (_topic, listener) => news.subscribe(listener),
      },
      dailyActivity: {
        summaries: {
          getSnapshot: summaries.get,
          subscribe: summaries.subscribe,
        },
      },
      timers: {
        ...createHostTimersCapability(console.error),
        onResume: (listener) => resumed.subscribe(listener),
      },
    },
    console,
  );
  const host = createRuntimeHost(
    new RpcPeer(extensionPort, () => {}),
    bridge.description,
    {
      log: () => {},
      reportError: (error) => {
        throw error;
      },
    },
  );
  const heard: unknown[] = [];
  host.config?.subscribe((next) => heard.push(next));
  host.ipc?.subscribe("news", (payload) => heard.push(payload));
  host.timers?.onResume?.(() => heard.push("resumed"));
  await Bun.sleep(0);

  const summary = { title: "Tasks", detail: "1 open" };
  values.set({ units: "imperial" });
  signIn.set({ status: "connected", isAuthenticated: true });
  summaries.set([summary]);
  news.set("hello");
  resumed.set(undefined);
  await Bun.sleep(0);
  expect(host.config?.getValues()).toEqual({ units: "imperial" });
  expect(host.oauth?.isAuthenticated()).toBe(true);
  expect(host.dailyActivity?.summaries?.getSnapshot()).toEqual([summary]);
  expect(heard).toEqual([{ units: "imperial" }, "hello", "resumed"]);

  bridge.close();
  expect(
    [values, signIn, summaries, news, resumed].map((source) =>
      source.listeners(),
    ),
  ).toEqual([0, 0, 0, 0, 0]);
});
