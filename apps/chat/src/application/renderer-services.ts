import { DEFAULT_CHARACTER_SETTINGS } from "../../shared/character";
import type { ElectronAPI } from "../../shared/ipc";
import { ExperienceService } from "./experience-service";
import { ConnectionManagementService } from "./connection-management-service";
import { ScheduledActionService } from "./scheduled-action-service";
import { AppService } from "./app-service";
import { CharacterCommandService } from "./character-command-service";
import { ChatService } from "./chat-service";
import { ConversationAppClient } from "./conversation-app-client";
import { DraftMaterialService } from "./draft-material-service";
import { ConversationPanelService } from "./conversation-panel-service";
import { ExtensionSlotService } from "./extension-slot-service";
import { ExtensionManagementService } from "./extension-management-service";
import { SetupService } from "./setup-service";
import { createElectronChatGateway } from "../infrastructure/electron-chat-gateway";
import { prepareAttachment } from "../infrastructure/prepare-attachment";

export interface RendererServices {
  experience: ExperienceService;
  app: AppService;
  setup: SetupService;
  chat: ChatService;
  characterCommands: CharacterCommandService;
  extensionSlots: ExtensionSlotService;
  conversationPanels: ConversationPanelService;
  conversationApps: ConversationAppClient;
  draftMaterials: DraftMaterialService;
  extensions: ExtensionManagementService;
  connections: ConnectionManagementService;
  scheduled: ScheduledActionService;
  reportError(error: unknown): void;
}

export function createRendererServices(api: ElectronAPI): RendererServices {
  const reportError = (error: unknown) => {
    console.error("Renderer service failed", error);
  };
  return {
    experience: new ExperienceService(api),
    app: new AppService(api),
    setup: new SetupService(api),
    chat: new ChatService(
      createElectronChatGateway(api),
      DEFAULT_CHARACTER_SETTINGS,
    ),
    characterCommands: new CharacterCommandService((requestId, state) => {
      void api.replyCharacterState(requestId, state).catch(reportError);
    }),
    extensionSlots: new ExtensionSlotService(api, reportError),
    conversationPanels: new ConversationPanelService(api, reportError),
    conversationApps: new ConversationAppClient(api),
    draftMaterials: new DraftMaterialService(
      api,
      prepareAttachment,
      reportError,
    ),
    extensions: new ExtensionManagementService(api),
    connections: new ConnectionManagementService(api),
    scheduled: new ScheduledActionService(api),
    reportError,
  };
}
