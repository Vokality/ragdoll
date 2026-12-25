import { describe, expect, it } from "bun:test";
import {
  createRegistry,
  type ExtensionHostEnvironment,
  type HostTimersCapability,
} from "@vokality/ragdoll-extensions";
import {
  createExtensionPackageDescriptor,
  parseExtensionPackageJson,
} from "@vokality/ragdoll-extensions/loader";
import packageJson from "../package.json" with { type: "json" };
import {
  createTestHost,
  systemTimers,
} from "../../ragdoll-extensions/tests/test-host.js";
import {
  CHARACTER_STATE_TOPIC,
  createExtension,
  parseCharacterCommand,
} from "./index.js";

function hostWithIpc(
  publish: (topic: string, payload: unknown) => void,
  subscribe: NonNullable<ExtensionHostEnvironment["ipc"]>["subscribe"] = () =>
    () =>
      undefined,
  timers?: HostTimersCapability,
): ExtensionHostEnvironment {
  return createTestHost(["ipc", "timers"], {
    ipc: { publish, subscribe },
    ...(timers ? { timers } : {}),
  }).host;
}

describe("Character package boundaries", () => {
  it("publishes its required host capabilities in package and runtime manifests", () => {
    const descriptor = createExtensionPackageDescriptor(
      parseExtensionPackageJson(JSON.stringify(packageJson)),
    );
    expect(descriptor?.requiredCapabilities).toEqual(["ipc", "timers"]);
    expect(createExtension().manifest.requiredCapabilities).toEqual([
      "ipc",
      "timers",
    ]);
    expect(createExtension().manifest.optionalCapabilities).toEqual([]);
  });

  it("forwards setMood through the owned extension-tool IPC topic", async () => {
    const published: Array<{ topic: string; payload: unknown }> = [];
    const registry = createRegistry({
      now: Date.now,
      onListenerError: () => undefined,
    });
    await registry.register(createExtension(), {
      host: hostWithIpc((topic, payload) => {
        published.push({ topic, payload });
      }),
    });

    const result = await registry.executeTool("setMood", {
      mood: "smile",
      duration: 0.4,
    });

    expect(result).toEqual({
      success: true,
      data: { forwarded: true },
    });
    expect(published).toEqual([
      {
        topic: "extension-tool:character",
        payload: {
          extensionId: "character",
          tool: "setMood",
          args: { mood: "smile", duration: 0.4 },
        },
      },
    ]);
    await registry.destroy();
  });

  it("forwards setExpression through the owned extension-tool IPC topic", async () => {
    const published: Array<{ topic: string; payload: unknown }> = [];
    const registry = createRegistry({
      now: Date.now,
      onListenerError: () => undefined,
    });
    await registry.register(createExtension(), {
      host: hostWithIpc((topic, payload) => {
        published.push({ topic, payload });
      }),
    });

    const result = await registry.executeTool("setExpression", {
      smile: 0.5,
      gazeX: -0.2,
      duration: 0.4,
    });

    expect(result).toEqual({
      success: true,
      data: { forwarded: true },
    });
    expect(published).toEqual([
      {
        topic: "extension-tool:character",
        payload: {
          extensionId: "character",
          tool: "setExpression",
          args: { smile: 0.5, gazeX: -0.2, duration: 0.4 },
        },
      },
    ]);
    await registry.destroy();
  });

  it("rejects non-finite setExpression fields before IPC", async () => {
    const published: unknown[] = [];
    const registry = createRegistry({
      now: Date.now,
      onListenerError: () => undefined,
    });
    await registry.register(createExtension(), {
      host: hostWithIpc((_topic, payload) => published.push(payload)),
    });
    try {
      const fields = [
        "smile",
        "frown",
        "brows",
        "eyesOpen",
        "jaw",
        "gazeX",
        "gazeY",
        "duration",
      ] as const;
      for (const value of [NaN, Infinity, "-1", null]) {
        for (const field of fields) {
          expect(
            (await registry.executeTool("setExpression", { [field]: value }))
              .success,
          ).toBe(false);
        }
      }
      expect(published).toEqual([]);
    } finally {
      await registry.destroy();
    }
  });

  it("rejects out-of-range setExpression fields before IPC", async () => {
    const published: unknown[] = [];
    const registry = createRegistry({
      now: Date.now,
      onListenerError: () => undefined,
    });
    await registry.register(createExtension(), {
      host: hostWithIpc((_topic, payload) => published.push(payload)),
    });
    try {
      expect(
        (await registry.executeTool("setExpression", { smile: 1.1 })).success,
      ).toBe(false);
      expect(
        (await registry.executeTool("setExpression", { eyesOpen: 1.31 }))
          .success,
      ).toBe(false);
      expect(
        (await registry.executeTool("setExpression", { brows: -1.01 })).success,
      ).toBe(false);
      expect(
        (await registry.executeTool("setExpression", { duration: 5.01 }))
          .success,
      ).toBe(false);
      expect(published).toEqual([]);
    } finally {
      await registry.destroy();
    }
  });

  it("accepts empty and in-range setExpression patches", async () => {
    const published: Array<{ topic: string; payload: unknown }> = [];
    const registry = createRegistry({
      now: Date.now,
      onListenerError: () => undefined,
    });
    await registry.register(createExtension(), {
      host: hostWithIpc((topic, payload) => {
        published.push({ topic, payload });
      }),
    });
    try {
      const patches: Array<Record<string, number>> = [
        {},
        { smile: 0 },
        { eyesOpen: 1.3 },
        { duration: 0 },
      ];
      for (const args of patches) {
        expect(
          (await registry.executeTool("setExpression", args)).success,
        ).toBe(true);
      }
      expect(published).toEqual(
        patches.map((args) => ({
          topic: "extension-tool:character",
          payload: {
            extensionId: "character",
            tool: "setExpression",
            args,
          },
        })),
      );
    } finally {
      await registry.destroy();
    }
  });

  it("exposes a Grok-safe setExpression schema of optional numbers", async () => {
    const registry = createRegistry({
      now: Date.now,
      onListenerError: () => undefined,
    });
    await registry.register(createExtension(), {
      host: hostWithIpc(() => undefined),
    });
    try {
      const tool = registry
        .getAllTools()
        .find((entry) => entry.function.name === "setExpression");
      if (!tool) throw new Error("setExpression tool was not registered");
      const parameters = tool.function.parameters;
      expect(parameters.required).toBeUndefined();
      expect("anyOf" in parameters).toBe(false);
      expect(Object.keys(parameters.properties).sort()).toEqual(
        [
          "brows",
          "duration",
          "eyesOpen",
          "frown",
          "gazeX",
          "gazeY",
          "jaw",
          "smile",
        ].sort(),
      );
      for (const property of Object.values(parameters.properties)) {
        expect(property.type).toBe("number");
        expect("anyOf" in property).toBe(false);
      }
    } finally {
      await registry.destroy();
    }
  });

  it("forwards resetExpression and clearAction, and rejects unknown axes", async () => {
    const published: unknown[] = [];
    const registry = createRegistry({
      now: Date.now,
      onListenerError: () => undefined,
    });
    await registry.register(createExtension(), {
      host: hostWithIpc((_topic, payload) => published.push(payload)),
    });
    try {
      expect(
        (await registry.executeTool("resetExpression", { axes: ["jawline"] }))
          .success,
      ).toBe(false);
      expect(published).toEqual([]);

      await registry.executeTool("resetExpression", {
        axes: ["gazeX", "gazeY"],
        duration: 0,
      });
      await registry.executeTool("resetExpression", {});
      await registry.executeTool("clearAction", {});

      expect(published).toEqual([
        {
          extensionId: "character",
          tool: "resetExpression",
          args: { axes: ["gazeX", "gazeY"], duration: 0 },
        },
        { extensionId: "character", tool: "resetExpression", args: {} },
        { extensionId: "character", tool: "clearAction", args: {} },
      ]);
    } finally {
      await registry.destroy();
    }
  });

  it("returns the state the host publishes for its own request only", async () => {
    let deliver: (payload: unknown) => void = () => undefined;
    const requests: string[] = [];
    const registry = createRegistry({
      now: Date.now,
      onListenerError: () => undefined,
    });
    const state = {
      mood: "smile",
      action: null,
      headPose: { yawDegrees: 10, pitchDegrees: 0 },
      expression: { gazeX: 0.5 },
    };
    await registry.register(createExtension(), {
      host: hostWithIpc(
        (_topic, payload) => {
          const { requestId } = parseCharacterCommand(
            "getCharacterState",
            (payload as { args: Record<string, unknown> }).args,
          ).args as { requestId: string };
          requests.push(requestId);
          // A reply to someone else's request must be ignored.
          deliver({ requestId: "other", state: { mood: "sad" } });
          deliver({ requestId, state });
        },
        (topic, listener) => {
          expect(topic).toBe(CHARACTER_STATE_TOPIC);
          deliver = listener;
          return () => undefined;
        },
      ),
    });
    try {
      expect(await registry.executeTool("getCharacterState", {})).toEqual({
        success: true,
        data: state,
      });
      expect(requests).toHaveLength(1);
    } finally {
      await registry.destroy();
    }
  });

  it("reports that the character is off screen when no reply arrives", async () => {
    const scheduled = Promise.withResolvers<() => void>();
    const registry = createRegistry({
      now: Date.now,
      onListenerError: () => undefined,
    });
    await registry.register(createExtension(), {
      host: hostWithIpc(
        () => undefined,
        () => () => undefined,
        {
          ...systemTimers,
          setTimeout: (callback) => {
            scheduled.resolve(callback);
            return 1;
          },
        },
      ),
    });
    try {
      const read = registry.executeTool("getCharacterState", {});
      (await scheduled.promise)();
      expect(await read).toMatchObject({ success: false, retryable: false });
    } finally {
      await registry.destroy();
    }
  });

  it("parses forwarded calls into one typed command contract", () => {
    expect(
      parseCharacterCommand("setHeadPose", { yawDegrees: 10, extra: true }),
    ).toEqual({ tool: "setHeadPose", args: { yawDegrees: 10 } });
    expect(parseCharacterCommand("clearAction", { anything: 1 })).toEqual({
      tool: "clearAction",
      args: {},
    });
    expect(() => parseCharacterCommand("setMood", { mood: "bored" })).toThrow(
      "Invalid mood",
    );
    expect(() => parseCharacterCommand("dance", {})).toThrow(
      "Unsupported character command",
    );
  });

  it("rejects registration when the host advertises ipc without an implementation", async () => {
    const registry = createRegistry({
      now: Date.now,
      onListenerError: () => undefined,
    });
    await expect(
      registry.register(createExtension(), {
        host: { capabilities: new Set(["ipc", "timers"]) },
      }),
    ).rejects.toThrow("without an implementation");
  });
});

it("rejects non-finite and out-of-range character parameters before IPC", async () => {
  const published: unknown[] = [];
  const registry = createRegistry({
    now: Date.now,
    onListenerError: () => undefined,
  });
  await registry.register(createExtension(), {
    host: hostWithIpc((_topic, payload) => published.push(payload)),
  });
  try {
    for (const value of [NaN, Infinity, -Infinity, "1", null]) {
      for (const [name, args] of [
        ["setMood", { mood: "smile", duration: value }],
        ["triggerAction", { action: "wink", duration: value }],
        ["setHeadPose", { yawDegrees: value }],
        ["setHeadPose", { pitchDegrees: value }],
        ["setHeadPose", { duration: value }],
      ] satisfies Array<[string, Record<string, unknown>]>) {
        expect((await registry.executeTool(name, args)).success).toBe(false);
      }
    }
    expect(
      (await registry.executeTool("setHeadPose", { yawDegrees: 36 })).success,
    ).toBe(false);
    expect(published).toEqual([]);
    expect(
      (await registry.executeTool("setMood", { mood: "smile", duration: 0 }))
        .success,
    ).toBe(true);
    expect(
      (
        await registry.executeTool("setHeadPose", {
          yawDegrees: -35,
          pitchDegrees: 20,
          duration: 2,
        })
      ).success,
    ).toBe(true);
    expect(published).toHaveLength(2);
  } finally {
    await registry.destroy();
  }
});

it("aborts pending getCharacterState reads on signal abort and handles async IPC rejection", async () => {
  const cleared: unknown[] = [];
  const pendingTimers = new Set<number>();
  let nextTimer = 1;
  const timers: HostTimersCapability = {
    setTimeout: () => {
      const id = nextTimer++;
      pendingTimers.add(id);
      return id;
    },
    clearTimeout: (handle) => {
      pendingTimers.delete(handle as number);
      cleared.push(handle);
    },
    setInterval: () => 0,
    clearInterval: () => undefined,
  };
  const registry = createRegistry({
    now: Date.now,
    onListenerError: () => undefined,
  });
  await registry.register(createExtension(), {
    host: hostWithIpc(() => undefined, undefined, timers),
  });
  try {
    expect(registry.getToolOwner("getCharacterState")?.effect).toBe("read");
    const abort = new AbortController();
    const pending = registry.executeTool(
      "getCharacterState",
      {},
      { signal: abort.signal },
    );
    await Bun.sleep(0);
    expect(pendingTimers.size).toBe(1);
    abort.abort();
    expect(await pending).toMatchObject({
      success: false,
      retryable: false,
    });
    expect(pendingTimers.size).toBe(0);
    expect(cleared).toHaveLength(1);
  } finally {
    await registry.destroy();
  }

  const failingRegistry = createRegistry({
    now: Date.now,
    onListenerError: () => undefined,
  });
  await failingRegistry.register(createExtension(), {
    host: hostWithIpc(
      () => Promise.reject(new Error("ipc offline")),
      undefined,
      timers,
    ),
  });
  try {
    expect(
      await failingRegistry.executeTool("getCharacterState", {}),
    ).toMatchObject({
      success: false,
      error: "ipc offline",
    });
    expect(pendingTimers.size).toBe(0);
  } finally {
    await failingRegistry.destroy();
  }
});
