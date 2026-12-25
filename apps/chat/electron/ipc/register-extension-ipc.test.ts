import { describe, expect, it } from "bun:test";
import type { IpcMain } from "electron";
import { IPC_CHANNELS } from "../../shared/ipc.js";
import type { ExtensionManager } from "../services/extension-manager.js";
import type { ExtensionOperationsService } from "../services/extension-operations-service.js";
import { IpcRegistrar } from "./registrar.js";
import { registerExtensionIpc } from "./register-extension-ipc.js";

describe("registerExtensionIpc", () => {
  it("validates extension payloads and enforces authorization", async () => {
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

    const savedConfigs: Record<string, unknown>[] = [];
    const manager = {
      getStoppedExtension: () => null,
      retryExtension: async () => undefined,
      getDiscoveredExtensions: () => [],
      getAllSlots: () => [],
      getSlotState: () => null,
      executeSlotAction: async () => ({ success: true as const }),
      getOAuthState: () => undefined,
      startOAuthFlow: async () => "https://example.com/auth",
      disconnectOAuth: async () => undefined,
      getConfigStatus: () => undefined,
      getConfigSchema: () => null,
      setConfigValues: async (_id: string, values: Record<string, unknown>) => {
        savedConfigs.push(values);
      },
    } as unknown as ExtensionManager;

    const operations = {
      getDisabled: async () => [],
      setDisabled: async (ids: string[]) => ({
        success: true as const,
        disabled: ids,
      }),
      getMarketplace: async () => [],
      installFromMarketplace: async () => ({
        success: false as const,
        error: "nope",
      }),
      install: async () => ({ success: false as const, error: "nope" }),
      uninstall: async () => ({ success: true as const }),
      getInstalled: async () => [],
      checkUpdates: async () => [],
      update: async () => ({ success: false as const, error: "nope" }),
    } as unknown as ExtensionOperationsService;

    registerExtensionIpc(registrar, manager, operations);
    const invoke = (channel: string, ...args: unknown[]): unknown => {
      const handler = handlers.get(channel);
      if (!handler) throw new Error(`Missing handler for ${channel}`);
      return Reflect.apply(handler, undefined, [undefined, ...args]);
    };

    const configResult = await invoke(IPC_CHANNELS.setConfigValues, "weather", {
      units: "celsius",
      enabled: true,
    });
    expect(configResult).toEqual({ success: true });
    expect(savedConfigs).toEqual([{ units: "celsius", enabled: true }]);

    // Rejects nested objects in config values (shared configValuesSchema)
    const badConfig = await invoke(IPC_CHANNELS.setConfigValues, "weather", {
      nested: { illegal: true },
    });
    expect(badConfig).toMatchObject({ success: false });

    expect(() => invoke(IPC_CHANNELS.setDisabledExtensions, [""])).toThrow();
    expect(() =>
      invoke(IPC_CHANNELS.installExtensionFromGitHub, "not-a-url"),
    ).toThrow();

    authorized = false;
    expect(() => invoke(IPC_CHANNELS.getDiscoveredExtensions)).toThrow(
      "Unauthorized",
    );

    await registrar.dispose();
    expect(handlers.size).toBe(0);
  });
});
