import { expect, it } from "bun:test";
import type { IpcMain } from "electron";
import { IPC_CHANNELS } from "../../shared/ipc.js";
import { ScheduledActionService } from "../services/scheduled-action-service.js";
import { createInMemoryStorageRepository } from "../test-support/in-memory-storage-repository.js";
import { registerScheduledActionIpc } from "./register-scheduled-action-ipc.js";
import { IpcRegistrar } from "./registrar.js";

it("lists and cancels scheduled actions, and rejects a malformed id", async () => {
  const handlers = new Map<string, Parameters<IpcMain["handle"]>[1]>();
  const registrar = new IpcRegistrar(
    {
      handle: (name, handler) => {
        handlers.set(name, handler);
      },
      removeHandler: (name) => {
        handlers.delete(name);
      },
    },
    () => true,
  );
  const actions = new ScheduledActionService(
    createInMemoryStorageRepository(),
    {},
    {
      startTurns: async () => {},
      changed: () => {},
      createId: () => crypto.randomUUID(),
    },
  );
  registerScheduledActionIpc(registrar, actions);
  const invoke = (channel: string, ...args: unknown[]): unknown => {
    const handler = handlers.get(channel);
    if (!handler) throw new Error("Missing handler");
    return Reflect.apply(handler, undefined, [undefined, ...args]);
  };
  const { id } = await actions.add({
    title: "Check the price",
    instructions: "Look it up.",
    schedule: { date: "2099-01-01", time: "09:00" },
  });
  expect(await invoke(IPC_CHANNELS.getScheduledActions)).toMatchObject([
    { id, title: "Check the price" },
  ]);
  await expect(
    invoke(IPC_CHANNELS.cancelScheduledAction, "everything"),
  ).rejects.toThrow();
  expect(await invoke(IPC_CHANNELS.getScheduledActions)).toHaveLength(1);
  // Cancelling twice is harmless: a run may finish while the user decides.
  for (let attempt = 0; attempt < 2; attempt++)
    expect(await invoke(IPC_CHANNELS.cancelScheduledAction, id)).toEqual({
      success: true,
    });
  expect(await invoke(IPC_CHANNELS.getScheduledActions)).toEqual([]);
});
