import { z } from "zod";
import { IPC_CHANNELS } from "../../shared/ipc.js";
import type { ScheduledActionService } from "../services/scheduled-action-service.js";
import type { IpcRegistrar } from "./registrar.js";

export function registerScheduledActionIpc(
  ipc: IpcRegistrar,
  actions: ScheduledActionService,
): void {
  ipc.handle(IPC_CHANNELS.getScheduledActions, () => actions.list());
  ipc.handle(
    IPC_CHANNELS.cancelScheduledAction,
    async (_event, id: unknown) => {
      // One that already ran is gone, which is what the user wanted.
      await actions.cancel(z.uuid().parse(id));
      return { success: true };
    },
  );
}
