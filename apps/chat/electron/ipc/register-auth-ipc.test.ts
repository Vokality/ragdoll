import { describe, expect, it } from "bun:test";
import type { IpcMain } from "electron";
import { IPC_CHANNELS } from "../../shared/ipc.js";
import type { ApiKeyService } from "../services/api-key-service.js";
import { IpcRegistrar } from "./registrar.js";
import { registerAuthIpc } from "./register-auth-ipc.js";

describe("registerAuthIpc", () => {
  it("validates provider ids and keys and rejects unauthorized callers", async () => {
    const handlers = new Map<string, Parameters<IpcMain["handle"]>[1]>();
    let authorized = true;
    const registrar = new IpcRegistrar(
      {
        handle: (channel, handler) => {
          handlers.set(channel, handler);
        },
        removeHandler: (channel) => {
          handlers.delete(channel);
        },
      },
      () => authorized,
    );

    const calls: string[] = [];
    const apiKeys = {
      listProviders: async () => [],
      selectProvider: async (id: string) => {
        calls.push(`select:${id}`);
        return { success: true as const };
      },
      hasKey: async () => true,
      setKey: async ({ provider }: { provider: string; key: string }) => {
        calls.push(`set:${provider}`);
        return { success: true as const };
      },
      validateKey: async ({ provider }: { provider: string; key: string }) => {
        calls.push(`validate:${provider}`);
        return { success: true as const };
      },
      clearKey: async (provider?: string) => {
        calls.push(`clear:${provider ?? "current"}`);
        return { success: true as const };
      },
    } as unknown as ApiKeyService;

    registerAuthIpc(registrar, apiKeys);
    const invoke = (channel: string, ...args: unknown[]): unknown => {
      const handler = handlers.get(channel);
      if (!handler) throw new Error(`Missing handler for ${channel}`);
      return Reflect.apply(handler, undefined, [undefined, ...args]);
    };

    await invoke(IPC_CHANNELS.selectModelProvider, "openai");
    await invoke(IPC_CHANNELS.setApiKey, {
      provider: "openai",
      key: "sk-test-1234567890abcdef",
    });
    await invoke(IPC_CHANNELS.clearApiKey, undefined);
    expect(calls).toEqual(["select:openai", "set:openai", "clear:current"]);

    expect(() =>
      invoke(IPC_CHANNELS.selectModelProvider, "unknown-provider"),
    ).toThrow();
    expect(() =>
      invoke(IPC_CHANNELS.setApiKey, { provider: "openai", key: "" }),
    ).toThrow();

    authorized = false;
    expect(() => invoke(IPC_CHANNELS.hasApiKey)).toThrow("Unauthorized");
    expect(() => invoke(IPC_CHANNELS.clearApiKey, "openai")).toThrow(
      "Unauthorized",
    );

    await registrar.dispose();
    expect(handlers.size).toBe(0);
  });
});
