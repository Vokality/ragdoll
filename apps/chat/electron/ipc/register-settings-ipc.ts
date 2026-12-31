import {
  CHARACTER_THEME_IDS,
  CHARACTER_VARIANT_IDS,
} from "../../shared/character.js";
import { IPC_CHANNELS } from "../../shared/ipc.js";
import { z } from "zod";
import type { StorageRepository } from "../infrastructure/storage-repository.js";
import type { IpcRegistrar } from "./registrar.js";
import type { AppUpdateService } from "../services/app-update-service.js";

const settingsUpdateSchema = z.strictObject({
  theme: z.enum(CHARACTER_THEME_IDS).optional(),
  variant: z.enum(CHARACTER_VARIANT_IDS).optional(),
});

export function registerSettingsIpc(
  ipc: IpcRegistrar,
  storage: StorageRepository,
  updates?: AppUpdateService,
): void {
  ipc.handle(IPC_CHANNELS.getAppUpdate, () => updates?.snapshot ?? null);
  ipc.handle(IPC_CHANNELS.checkAppUpdate, () => {
    // The state event carries completion. Do not hold shutdown open on the network.
    void updates?.check();
  });
  ipc.handle(IPC_CHANNELS.applyAppUpdate, async (_event, version) => {
    const requested = z.string().min(1).parse(version);
    await updates?.apply(requested);
  });
  ipc.handle(IPC_CHANNELS.getSettings, async () => {
    const { theme, variant } = (await storage.read()).settings;
    return { theme, variant };
  });
  ipc.handle(IPC_CHANNELS.setSettings, async (_event, update: unknown) => {
    const settings = settingsUpdateSchema.parse(update);
    await storage.update((draft) => {
      draft.settings = { ...draft.settings, ...settings };
    });
    return { success: true as const };
  });
}
