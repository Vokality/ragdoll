import {
  modelProviderIdSchema,
  providerKeySchema,
} from "../../shared/model-provider.js";
import { IPC_CHANNELS } from "../../shared/ipc.js";
import type { ApiKeyService } from "../services/api-key-service.js";
import type { IpcRegistrar } from "./registrar.js";

export function registerAuthIpc(
  ipc: IpcRegistrar,
  apiKeys: ApiKeyService,
): void {
  ipc.handle(IPC_CHANNELS.getModelProviders, () => apiKeys.listProviders());
  ipc.handle(IPC_CHANNELS.selectModelProvider, (_event, provider: unknown) =>
    apiKeys.selectProvider(modelProviderIdSchema.parse(provider)),
  );
  ipc.handle(IPC_CHANNELS.hasApiKey, () => apiKeys.hasKey());
  ipc.handle(IPC_CHANNELS.setApiKey, (_event, key: unknown) =>
    apiKeys.setKey(providerKeySchema.parse(key)),
  );
  ipc.handle(IPC_CHANNELS.validateApiKey, (_event, key: unknown) =>
    apiKeys.validateKey(providerKeySchema.parse(key)),
  );
  ipc.handle(IPC_CHANNELS.clearApiKey, (_event, provider: unknown) =>
    apiKeys.clearKey(modelProviderIdSchema.optional().parse(provider)),
  );
}
