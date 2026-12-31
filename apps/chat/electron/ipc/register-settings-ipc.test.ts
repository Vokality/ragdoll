import { describe, expect, it } from "bun:test";
import type { IpcMain } from "electron";
import { IPC_CHANNELS } from "../../shared/ipc.js";
import { createInMemoryStorageRepository } from "../test-support/in-memory-storage-repository.js";
import { IpcRegistrar } from "./registrar.js";
import { registerSettingsIpc } from "./register-settings-ipc.js";

describe("registerSettingsIpc", () => {
  it("persists valid character settings, rejects unknown fields/variants, and enforces authorization", async () => {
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

    const storage = createInMemoryStorageRepository();
    registerSettingsIpc(registrar, storage);

    const invoke = (channel: string, ...args: unknown[]): unknown => {
      const handler = handlers.get(channel);
      if (!handler) throw new Error(`Missing handler for ${channel}`);
      return Reflect.apply(handler, undefined, [undefined, ...args]);
    };

    expect(await invoke(IPC_CHANNELS.getSettings)).toEqual({
      theme: "default",
      variant: "human",
    });
    expect(await invoke(IPC_CHANNELS.getAppUpdate)).toBeNull();
    await expect(
      Promise.resolve(
        invoke(IPC_CHANNELS.applyAppUpdate, {
          version: "1.2.3",
          url: "https://example.org/installer",
        }),
      ),
    ).rejects.toThrow();
    expect(
      await invoke(IPC_CHANNELS.setSettings, {
        theme: "robot",
        variant: "einstein",
      }),
    ).toEqual({ success: true });
    expect(await invoke(IPC_CHANNELS.getSettings)).toEqual({
      theme: "robot",
      variant: "einstein",
    });

    await expect(
      Promise.resolve(invoke(IPC_CHANNELS.setSettings, { variant: "bogus" })),
    ).rejects.toThrow();
    await expect(
      Promise.resolve(
        invoke(IPC_CHANNELS.setSettings, { theme: "robot", extra: true }),
      ),
    ).rejects.toThrow();

    authorized = false;
    expect(() => invoke(IPC_CHANNELS.getSettings)).toThrow("Unauthorized");
    expect(() => invoke(IPC_CHANNELS.checkAppUpdate)).toThrow("Unauthorized");
    expect(() => invoke(IPC_CHANNELS.applyAppUpdate, "1.2.3")).toThrow(
      "Unauthorized",
    );

    await registrar.dispose();
    expect(handlers.size).toBe(0);
  });
});
