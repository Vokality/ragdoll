import { readableEncryption } from "../test-support/readable-encryption.js";
import { IPC_CHANNELS } from "../../shared/ipc.js";
import { expect, it } from "bun:test";
import type { IpcMain } from "electron";
import { IpcRegistrar } from "./registrar.js";
import { registerConnectionIpc } from "./register-connection-ipc.js";
import { ConnectionService } from "../services/connection-service.js";
import { ConnectionCredentialRepository } from "../infrastructure/connection-credential-repository.js";
import { createInMemoryStorageRepository } from "../test-support/in-memory-storage-repository.js";

it("connection IPC rejects unknown payloads and unauthorized renderer requests", async () => {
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
  const credentials = new ConnectionCredentialRepository(
    storage,
    readableEncryption,
  );
  const service = new ConnectionService(
    storage,
    credentials,
    {
      connect: async () => {
        throw new Error("Not used");
      },
    },
    () => {},
  );
  registerConnectionIpc(registrar, service);
  const invoke = (channel: string, ...args: unknown[]): unknown => {
    const handler = handlers.get(channel);
    if (!handler) throw new Error("Missing handler");
    return Reflect.apply(handler, undefined, [undefined, ...args]);
  };
  await expect(
    Promise.resolve(
      invoke(IPC_CHANNELS.searchConnectionCatalog, {
        query: "docs",
        url: "https://example.com",
      }),
    ),
  ).rejects.toThrow();
  const input = {
    name: "Public",
    serverUrl: "https://example.com/mcp",
    authentication: { type: "none" },
  };
  await expect(
    Promise.resolve(
      invoke(IPC_CHANNELS.saveConnection, { ...input, enabled: true }),
    ),
  ).rejects.toThrow();
  await invoke(IPC_CHANNELS.saveConnection, input);
  const id = service.list()[0]?.id;
  await expect(
    Promise.resolve(invoke(IPC_CHANNELS.setConnectionEnabled, id, "true")),
  ).rejects.toThrow();
  expect(service.list()[0]?.enabled).toBe(false);
  authorized = false;
  expect(() =>
    invoke(IPC_CHANNELS.searchConnectionCatalog, { query: "" }),
  ).toThrow("Unauthorized");
  expect(() => invoke(IPC_CHANNELS.removeConnection, id)).toThrow(
    "Unauthorized",
  );
  expect(service.list()).toHaveLength(1);
  authorized = true;
  await invoke(IPC_CHANNELS.removeConnection, id);
  expect(service.list()).toEqual([]);
  const local = {
    name: "Local",
    transport: "stdio",
    command: "node",
    args: ["server.js"],
    env: { API_KEY: "private-token" },
  };
  for (const extra of [{ approved: true }, { ...input }]) {
    await expect(
      Promise.resolve(
        invoke(IPC_CHANNELS.saveConnection, { ...local, ...extra }),
      ),
    ).rejects.toThrow();
  }
  const saved = await invoke(IPC_CHANNELS.saveConnection, local);
  expect(saved).not.toHaveProperty("env");
  expect(await invoke(IPC_CHANNELS.getConnections)).toEqual([saved]);
  expect(JSON.stringify(storage.snapshot())).not.toContain("private-token");
  await registrar.dispose();
  expect(handlers.size).toBe(0);
});
