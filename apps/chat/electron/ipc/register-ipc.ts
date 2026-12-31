import type { HostContextService } from "../services/host-context-service.js";
import type { AppUpdateService } from "../services/app-update-service.js";
import { IPC_CHANNELS } from "../../shared/ipc.js";
import { profileEditSchema } from "../../shared/profile.js";
import type { UserProfileService } from "../services/user-profile-service.js";
import type { ToolActivityService } from "../services/tool-activity-service.js";
import type { ExperienceService } from "../services/experience-service.js";
import { registerConnectionIpc } from "./register-connection-ipc.js";
import type { ConnectionService } from "../services/connection-service.js";
import type { ExtensionCardService } from "../services/extension-card-service.js";
import { registerCardIpc } from "./register-card-ipc.js";
import type { IpcMain, IpcMainInvokeEvent } from "electron";
import type { StorageRepository } from "../infrastructure/storage-repository.js";
import type { ScheduledActionService } from "../services/scheduled-action-service.js";
import type { NotificationService } from "../services/notification-service.js";
import type { ApiKeyService } from "../services/api-key-service.js";
import type { ChatApplicationService } from "../services/chat-application-service.js";
import type { ConversationViewService } from "../services/conversation-view-service.js";
import type { ExtensionManager } from "../services/extension-manager.js";
import type { ExtensionOperationsService } from "../services/extension-operations-service.js";
import type { ExternalNavigationService } from "../services/external-navigation-service.js";
import { IpcRegistrar } from "./registrar.js";
import { registerAuthIpc } from "./register-auth-ipc.js";
import { registerChatIpc } from "./register-chat-ipc.js";
import { registerScheduledActionIpc } from "./register-scheduled-action-ipc.js";
import { registerExtensionIpc } from "./register-extension-ipc.js";
import { registerSettingsIpc } from "./register-settings-ipc.js";
import { registerShellIpc } from "./register-shell-ipc.js";
import { registerCharacterIpc } from "./register-character-ipc.js";
import type { ConversationAppService } from "../services/conversation-app-service.js";
import type { AttachmentService } from "../services/attachment-service.js";
import type { ReferenceService } from "../services/reference-service.js";
import type { ExtensionMessageBus } from "../services/extension-message-bus.js";

export interface IpcServices {
  updates?: AppUpdateService;
  hostContext: HostContextService;
  profile: UserProfileService;
  experience: ExperienceService;
  activity: ToolActivityService;
  connections: ConnectionService;
  scheduledActions: ScheduledActionService;
  notifications: NotificationService;
  apiKeys: ApiKeyService;
  chat: ChatApplicationService;
  views: ConversationViewService;
  apps: ConversationAppService;
  attachments: AttachmentService;
  references: ReferenceService;
  extensions: ExtensionManager;
  cards: ExtensionCardService;
  extensionOperations: ExtensionOperationsService;
  navigation: ExternalNavigationService;
  storage: StorageRepository;
  messageBus: ExtensionMessageBus;
}

export function registerIpc(
  ipcMain: IpcMain,
  services: IpcServices,
  authorize: (event: IpcMainInvokeEvent) => boolean,
): () => Promise<void> {
  const registrar = new IpcRegistrar(ipcMain, authorize);
  try {
    registerHostContextIpc(registrar, services.hostContext);
    registrar.handle(IPC_CHANNELS.getNotificationsBlocked, () =>
      services.notifications.isBlocked(),
    );
    registrar.handle(IPC_CHANNELS.getExperience, () =>
      services.experience.snapshot(),
    );
    registrar.handle(IPC_CHANNELS.saveProfile, (_event, input: unknown) =>
      services.profile.edit(profileEditSchema.parse(input)),
    );
    registrar.handle(IPC_CHANNELS.beginExperience, async () => {
      if (!(await services.apiKeys.hasKey()))
        throw new Error("Add an API key before starting Lumen");
      await services.experience.begin();
    });
    registerConnectionIpc(registrar, services.connections);
    registerScheduledActionIpc(registrar, services.scheduledActions);
    registerAuthIpc(registrar, services.apiKeys);
    registerChatIpc(
      registrar,
      services.chat,
      services.activity,
      services.views,
      services.apps,
      services.attachments,
      services.references,
    );
    registerExtensionIpc(
      registrar,
      services.extensions,
      services.extensionOperations,
    );
    registerCardIpc(registrar, services.cards);
    registerSettingsIpc(registrar, services.storage, services.updates);
    registerShellIpc(registrar, services.navigation);
    registerCharacterIpc(registrar, services.messageBus);
  } catch (error) {
    void registrar.dispose();
    throw error;
  }
  return () => registrar.dispose();
}

export function registerHostContextIpc(
  registrar: IpcRegistrar,
  host: HostContextService,
) {
  registrar.handle(IPC_CHANNELS.getHostPresentation, () => host.presentation());
  registrar.handle(IPC_CHANNELS.refreshConnectivity, () => host.refreshLink());
}
