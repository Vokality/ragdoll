import type { ElectronAPI } from "../shared/ipc.ts";
import { DEFAULT_CHARACTER_SETTINGS } from "../shared/character.ts";
import type { ConversationBubblesProps } from "../src/components/conversation-bubbles.tsx";
import type { DraftMaterials } from "../src/hooks/use-draft.ts";
import { AppService } from "../src/application/app-service.ts";
import { CharacterCommandService } from "../src/application/character-command-service.ts";
import { ChatService } from "../src/application/chat-service.ts";
import { ConnectionManagementService } from "../src/application/connection-management-service.ts";
import { ConversationAppClient } from "../src/application/conversation-app-client.ts";
import { ConversationPanelService } from "../src/application/conversation-panel-service.ts";
import { DraftMaterialService } from "../src/application/draft-material-service.ts";
import { ExperienceService } from "../src/application/experience-service.ts";
import { ExtensionManagementService } from "../src/application/extension-management-service.ts";
import { ExtensionSlotService } from "../src/application/extension-slot-service.ts";
import type { RendererServices } from "../src/application/renderer-services.ts";
import { ScheduledActionService } from "../src/application/scheduled-action-service.ts";
import { SetupService } from "../src/application/setup-service.ts";
import { createElectronChatGateway } from "../src/infrastructure/electron-chat-gateway.ts";
import { prepareAttachment } from "../src/infrastructure/prepare-attachment.ts";

const noop = () => {};
const unsub = () => noop;

export function createFakeElectronAPI(
  overrides: Partial<ElectronAPI> = {},
): ElectronAPI {
  return {
    getHostPresentation: async () => ({ offline: false, motion: "full" }),
    onHostPresentationChanged: unsub,
    refreshConnectivity: async () => undefined,
    getToolActivity: async () => null,
    onToolActivityChanged: unsub,
    getNotificationsBlocked: async () => false,
    getAppUpdate: async () => null,
    onAppUpdateChanged: unsub,
    checkAppUpdate: async () => {},
    applyAppUpdate: async () => {},
    onNotificationsBlockedChanged: unsub,
    getExperience: async () => ({
      busy: false,
      needsFirstAction: false,
      error: null,
      profile: {
        name: null,
        nameDeclined: false,
        notes: [],
        longTermSummary: null,
        checkInsEnabled: true,
        revision: 0,
      },
    }),
    beginExperience: async () => undefined,
    saveProfile: async () => undefined,
    onExperienceChanged: unsub,
    onCharacterReaction: unsub,
    searchConnectionCatalog: async () => ({ listings: [] }),
    getConnections: async () => [],
    saveConnection: async () => {
      throw new Error("saveConnection not stubbed");
    },
    connectConnection: async () => ({ success: true }),
    disconnectConnection: async () => ({ success: true }),
    setConnectionEnabled: async () => ({ success: true }),
    removeConnection: async () => ({ success: true }),
    resetConnectionApprovals: async () => ({ success: true }),
    onConnectionsChanged: unsub,
    getScheduledActions: async () => [],
    cancelScheduledAction: async () => ({ success: true }),
    onScheduledActionsChanged: unsub,
    hasApiKey: async () => true,
    getModelProviders: async () => [],
    selectModelProvider: async () => ({ success: true }),
    setApiKey: async () => ({ success: true }),
    validateApiKey: async () => ({ valid: true }),
    clearApiKey: async () => ({ success: true }),
    openExternal: async () => ({ success: true }),
    sendMessage: async () => ({ success: true }),
    answerQuestion: async () => ({ success: true }),
    cancelMessage: async () => ({ success: true }),
    addAttachment: async () => {
      throw new Error("addAttachment not stubbed");
    },
    discardAttachment: async () => undefined,
    getAttachmentPreview: async () => null,
    searchReferences: async () => [],
    getConversation: async () => [],
    clearConversation: async () => ({ success: true }),
    onStreamingText: unsub,
    onConversationChanged: unsub,
    getConversationView: async () => null,
    executeViewAction: async () => ({ success: true }),
    onConversationViewChanged: unsub,
    openConversationApp: async () => ({
      status: "unavailable",
      reason: "Unavailable in fixture",
      canRetry: false,
    }),
    callAppTool: async () => ({ status: "failed", error: "Unavailable" }),
    readAppResource: async () => null,
    updateAppContext: async () => undefined,
    onFunctionCall: unsub,
    onStreamEnd: unsub,
    replyCharacterState: async () => ({ success: true }),
    getSettings: async () => DEFAULT_CHARACTER_SETTINGS,
    setSettings: async () => ({ success: true }),
    getActiveExtensionCard: async () => null,
    selectExtensionCard: async () => ({ success: true }),
    onActiveExtensionCardChanged: unsub,
    getExtensionSlots: async () => [],
    getSlotState: async () => null,
    retryExtension: async () => ({ success: true }),
    getDiscoveredExtensions: async () => [],
    getDisabledExtensions: async () => [],
    setDisabledExtensions: async () => ({ success: true }),
    onSlotStateChanged: unsub,
    onExtensionSlotsChanged: unsub,
    getStoppedExtension: async () => null,
    onStoppedExtensionChanged: unsub,
    executeSlotAction: async () => ({ success: true }),
    getOAuthState: async () => null,
    startOAuthFlow: async () => ({ success: true }),
    disconnectOAuth: async () => ({ success: true }),
    onOAuthConnected: unsub,
    onOAuthFailed: unsub,
    getConfigStatus: async () => null,
    getConfigSchema: async () => null,
    setConfigValues: async () => ({ success: true }),
    getExtensionMarketplace: async () => [],
    installMarketplaceExtension: async () => ({
      success: false,
      error: "Not stubbed",
    }),
    installExtensionFromGitHub: async () => ({
      success: false,
      error: "Not stubbed",
    }),
    uninstallExtension: async () => ({ success: true }),
    getUserInstalledExtensions: async () => [],
    checkExtensionUpdates: async () => [],
    updateExtension: async () => ({ success: false, error: "Not stubbed" }),
    ...overrides,
  };
}

export function createFakeRendererServices(
  overrides: Partial<RendererServices> = {},
  apiOverrides: Partial<ElectronAPI> = {},
): RendererServices {
  const api = createFakeElectronAPI(apiOverrides);
  const reportError =
    overrides.reportError ??
    ((error: unknown) => {
      throw error;
    });
  return {
    experience: new ExperienceService(api),
    app: new AppService(api),
    setup: new SetupService(api),
    chat: new ChatService(
      createElectronChatGateway(api),
      DEFAULT_CHARACTER_SETTINGS,
    ),
    characterCommands: new CharacterCommandService(() => undefined),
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
    ...overrides,
  };
}

export function createFakeConversationBubblesProps(
  overrides: Partial<ConversationBubblesProps> = {},
): ConversationBubblesProps {
  const api = createFakeElectronAPI();
  const reportError = (error: unknown) => {
    throw error;
  };
  return {
    items: [],
    isReady: true,
    isStreaming: false,
    panels: new ConversationPanelService(api, reportError),
    apps: new ConversationAppClient(api),
    onDraft: () => false,
    loadPreview: async () => null,
    onAnswer: async () => undefined,
    onAnswered: noop,
    ...overrides,
  };
}

export function createFakeDraftMaterials(
  overrides: Partial<DraftMaterials> = {},
): DraftMaterials {
  return {
    attach: async () => {
      throw new Error("Unexpected attachment");
    },
    discard: noop,
    preview: async () => null,
    search: async () => [],
    ...overrides,
  };
}

export function mustElement<T extends HTMLElement = HTMLElement>(
  id: string,
): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing #${id}`);
  return element as T;
}

export function mustQuery<T extends Element = HTMLElement>(
  selector: string,
  root: ParentNode = document,
): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`Missing ${selector}`);
  return element;
}

export async function runScenarios(
  scenarios: readonly [string, () => Promise<void> | void][],
): Promise<void> {
  const failures: string[] = [];
  for (const [name, fn] of scenarios) {
    try {
      await fn();
    } catch (error) {
      failures.push(
        `[${name}] ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
      );
    }
  }
  if (failures.length > 0) {
    throw new Error(failures.join("\n\n"));
  }
}
