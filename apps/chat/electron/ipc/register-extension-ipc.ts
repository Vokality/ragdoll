import { IPC_CHANNELS } from "../../shared/ipc.js";
import { slotActionRequestSchema } from "@vokality/ragdoll-extensions/slots";
import {
  marketplaceSelection,
  slotTargetSchema,
} from "../../shared/extensions.js";
import type { OperationResult } from "../../shared/operation.js";
import { z } from "zod";
import type { ExtensionManager } from "../services/extension-manager.js";
import type { ExtensionOperationsService } from "../services/extension-operations-service.js";
import type { IpcRegistrar } from "./registrar.js";

const idSchema = z.string().min(1);
const idsSchema = z.array(idSchema);
const configValueSchema = z.union([z.string(), z.number(), z.boolean()]);
const configValuesSchema = z.record(z.string(), configValueSchema);

async function operation(
  callback: () => Promise<void>,
): Promise<OperationResult> {
  try {
    await callback();
    return { success: true };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export function registerExtensionIpc(
  ipc: IpcRegistrar,
  manager: ExtensionManager,
  operations: ExtensionOperationsService,
): void {
  ipc.handle(IPC_CHANNELS.getStoppedExtension, () =>
    manager.getStoppedExtension(),
  );
  ipc.handle(IPC_CHANNELS.retryExtension, (_event, id: unknown) =>
    operation(() => manager.retryExtension(idSchema.parse(id))),
  );
  ipc.handle(IPC_CHANNELS.getDiscoveredExtensions, () =>
    manager.getDiscoveredExtensions(),
  );
  ipc.handle(IPC_CHANNELS.getDisabledExtensions, () =>
    operations.getDisabled(),
  );
  ipc.handle(
    IPC_CHANNELS.setDisabledExtensions,
    (_event, extensionIds: unknown) =>
      operations.setDisabled(idsSchema.parse(extensionIds)),
  );

  ipc.handle(IPC_CHANNELS.getExtensionSlots, () => manager.getAllSlots());
  ipc.handle(IPC_CHANNELS.getSlotState, (_event, target: unknown) =>
    manager.getSlotState(slotTargetSchema.parse(target)),
  );
  ipc.handle(
    IPC_CHANNELS.executeSlotAction,
    (_event, target: unknown, request: unknown) =>
      manager.executeSlotAction(
        slotTargetSchema.parse(target),
        slotActionRequestSchema.parse(request),
      ),
  );

  ipc.handle(
    IPC_CHANNELS.getOAuthState,
    (_event, extensionId: unknown) =>
      manager.getOAuthState(idSchema.parse(extensionId)) ?? null,
  );
  ipc.handle(IPC_CHANNELS.startOAuthFlow, (_event, extensionId: unknown) =>
    operation(async () => {
      await manager.startOAuthFlow(idSchema.parse(extensionId));
    }),
  );
  ipc.handle(IPC_CHANNELS.disconnectOAuth, (_event, extensionId: unknown) =>
    operation(() => manager.disconnectOAuth(idSchema.parse(extensionId))),
  );

  ipc.handle(
    IPC_CHANNELS.getConfigStatus,
    (_event, extensionId: unknown) =>
      manager.getConfigStatus(idSchema.parse(extensionId)) ?? null,
  );
  ipc.handle(IPC_CHANNELS.getConfigSchema, (_event, extensionId: unknown) =>
    manager.getConfigSchema(idSchema.parse(extensionId)),
  );
  ipc.handle(
    IPC_CHANNELS.setConfigValues,
    (_event, extensionId: unknown, values: unknown) =>
      operation(() =>
        manager.setConfigValues(
          idSchema.parse(extensionId),
          configValuesSchema.parse(values),
        ),
      ),
  );

  ipc.handle(IPC_CHANNELS.getExtensionMarketplace, () =>
    operations.getMarketplace(),
  );
  ipc.handle(IPC_CHANNELS.installMarketplaceExtension, (_event, selection) =>
    operations.installFromMarketplace(marketplaceSelection.parse(selection)),
  );
  ipc.handle(
    IPC_CHANNELS.installExtensionFromGitHub,
    (_event, repoUrl: unknown) =>
      operations.install(z.string().url().parse(repoUrl)),
  );
  ipc.handle(IPC_CHANNELS.uninstallExtension, (_event, extensionId: unknown) =>
    operations.uninstall(idSchema.parse(extensionId)),
  );
  ipc.handle(IPC_CHANNELS.getUserInstalledExtensions, () =>
    operations.getInstalled(),
  );
  ipc.handle(IPC_CHANNELS.checkExtensionUpdates, () =>
    operations.checkUpdates(),
  );
  ipc.handle(IPC_CHANNELS.updateExtension, (_event, extensionId, digest) =>
    operations.update(
      idSchema.parse(extensionId),
      marketplaceSelection.shape.sha256.optional().parse(digest),
    ),
  );
}
