import { describe, expect, it } from "bun:test";
import type { IpcMain } from "electron";
import { IPC_CHANNELS } from "../../shared/ipc.js";
import { ExternalNavigationService } from "../services/external-navigation-service.js";
import { IpcRegistrar } from "./registrar.js";
import { registerShellIpc } from "./register-shell-ipc.js";

describe("registerShellIpc", () => {
  it("validates URLs, forwards safe external links, and rejects unauthorized callers", async () => {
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

    const opened: string[] = [];
    const navigation = new ExternalNavigationService(async (url) => {
      opened.push(url);
    });
    registerShellIpc(registrar, navigation);

    const invoke = (channel: string, ...args: unknown[]): unknown => {
      const handler = handlers.get(channel);
      if (!handler) throw new Error(`Missing handler for ${channel}`);
      return Reflect.apply(handler, undefined, [undefined, ...args]);
    };

    expect(
      await invoke(IPC_CHANNELS.openExternal, "https://example.com/docs"),
    ).toEqual({ success: true });
    expect(opened).toEqual(["https://example.com/docs"]);

    expect(
      await invoke(IPC_CHANNELS.openExternal, "http://127.0.0.1:8080"),
    ).toMatchObject({ success: false });
    expect(() => invoke(IPC_CHANNELS.openExternal, "not-a-url")).toThrow();

    authorized = false;
    expect(() =>
      invoke(IPC_CHANNELS.openExternal, "https://example.com/"),
    ).toThrow("Unauthorized");

    await registrar.dispose();
    expect(handlers.size).toBe(0);
  });
});
