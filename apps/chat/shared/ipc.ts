import type {
  MarketplaceExtension,
  MarketplaceSelection,
} from "./extensions.js";
import type { HostPresentation } from "./host-presentation.js";
import type { SlotActionRequest } from "@vokality/ragdoll-extensions/slots";
import type { CharacterStateSnapshot } from "@vokality/ragdoll-extension-character";
import type {
  OAuthState,
  ExtensionConfigStatus,
  ConfigSchema,
  JsonValue,
  SerializedSlotState,
} from "@vokality/ragdoll-extensions";
import type { OperationResult } from "./operation.js";
import type {
  CharacterSettings,
  CharacterSettingsUpdate,
} from "./character.js";
import type {
  ModelProviderId,
  ModelProviderInfo,
  ProviderKey,
  ApiKeyValidationResult,
} from "./model-provider.js";
import type {
  ToolActivity,
  ExtensionInfo,
  SlotInfo,
  SlotChangeEvent,
  SlotTarget,
  OAuthConnectedEvent,
  OAuthFailedEvent,
  InstalledExtension,
  InstallResult,
  UpdateCheckResult,
} from "./extensions.js";
import type { CatalogPage, CatalogSearch } from "./connection-catalog.js";
import type { ConnectionSave, ConnectionInfo } from "./connections.js";
import type {
  ProfileEdit,
  ExperienceSnapshot,
  CharacterReaction,
} from "./profile.js";
import type {
  ConversationItem,
  ConversationViewChange,
  ChatRequest,
  ChatSendResult,
} from "./conversation.js";
import type {
  Attachment,
  AttachmentUpload,
  ReferenceSuggestion,
} from "./message-materials.js";
import type {
  AppApproval,
  AppContext,
  AppToolCall,
  AppToolOutcome,
  ConversationAppState,
} from "./conversation-app.js";
import type { ScheduledActionInfo } from "./scheduled-actions.js";
import type { AppUpdate } from "./app-update.js";
import type { InputResponse, InputTarget } from "./tool-input.js";

export interface ElectronAPI {
  getAppUpdate(): Promise<AppUpdate | null>;
  onAppUpdateChanged(callback: (state: AppUpdate) => void): () => void;
  checkAppUpdate(): Promise<void>;
  applyAppUpdate(version: string): Promise<void>;
  getHostPresentation(): Promise<HostPresentation>;
  onHostPresentationChanged(
    callback: (value: HostPresentation) => void,
  ): () => void;
  refreshConnectivity(): Promise<void>;
  getToolActivity(): Promise<ToolActivity | null>;
  onToolActivityChanged(
    callback: (activity: ToolActivity | null) => void,
  ): () => void;
  /** Whether the system refused to show the latest notification. */
  getNotificationsBlocked(): Promise<boolean>;
  onNotificationsBlockedChanged(
    callback: (blocked: boolean) => void,
  ): () => void;

  getExperience(): Promise<ExperienceSnapshot>;
  beginExperience(): Promise<void>;
  saveProfile(input: ProfileEdit): Promise<void>;
  onExperienceChanged(callback: () => void): () => void;
  onCharacterReaction(
    callback: (reaction: CharacterReaction) => void,
  ): () => void;

  searchConnectionCatalog(input: CatalogSearch): Promise<CatalogPage>;
  getConnections(): Promise<ConnectionInfo[]>;
  saveConnection(input: ConnectionSave): Promise<ConnectionInfo>;
  connectConnection(id: string): Promise<OperationResult>;
  disconnectConnection(id: string): Promise<OperationResult>;
  setConnectionEnabled(id: string, enabled: boolean): Promise<OperationResult>;
  removeConnection(id: string): Promise<OperationResult>;
  /** Ask again before every tool that can change something. */
  resetConnectionApprovals(id: string): Promise<OperationResult>;
  onConnectionsChanged(callback: () => void): () => void;

  getScheduledActions(): Promise<ScheduledActionInfo[]>;
  cancelScheduledAction(id: string): Promise<OperationResult>;
  onScheduledActionsChanged(callback: () => void): () => void;

  hasApiKey(): Promise<boolean>;
  getModelProviders(): Promise<ModelProviderInfo[]>;
  selectModelProvider(provider: ModelProviderId): Promise<OperationResult>;
  setApiKey(key: ProviderKey): Promise<OperationResult>;
  validateApiKey(key: ProviderKey): Promise<ApiKeyValidationResult>;
  clearApiKey(provider?: ModelProviderId): Promise<OperationResult>;
  openExternal(url: string): Promise<OperationResult>;

  sendMessage(message: ChatRequest): Promise<ChatSendResult>;
  /** Resolves when the reply it continues has finished. */
  answerQuestion(
    target: InputTarget,
    response: InputResponse,
  ): Promise<ChatSendResult>;
  cancelMessage(): Promise<OperationResult>;
  /** Rejects with a message for the user when the file cannot be used. */
  addAttachment(upload: AttachmentUpload): Promise<Attachment>;
  /** Drops a file from a draft. A file in a sent message stays. */
  discardAttachment(id: string): Promise<void>;
  /** An image as a data URL, or null when there is nothing to show. */
  getAttachmentPreview(id: string): Promise<string | null>;
  searchReferences(query: string): Promise<ReferenceSuggestion[]>;
  getConversation(): Promise<ConversationItem[]>;
  clearConversation(): Promise<OperationResult>;
  onStreamingText(
    callback: (text: string, messageId: string) => void,
  ): () => void;
  onConversationChanged(
    callback: (conversation: ConversationItem[]) => void,
  ): () => void;
  getConversationView(id: string): Promise<SerializedSlotState | null>;
  executeViewAction(
    id: string,
    request: SlotActionRequest,
  ): Promise<OperationResult>;
  onConversationViewChanged(
    callback: (change: ConversationViewChange) => void,
  ): () => void;
  openConversationApp(id: string): Promise<ConversationAppState>;
  /** Asks for approval until the user gives it, when the tool needs one. */
  callAppTool(
    id: string,
    call: AppToolCall,
    approval?: AppApproval,
  ): Promise<AppToolOutcome>;
  readAppResource(id: string, uri: string): Promise<JsonValue>;
  updateAppContext(id: string, context: AppContext): Promise<void>;
  onFunctionCall(
    callback: (name: string, args: Record<string, unknown>) => void,
  ): () => void;
  onStreamEnd(callback: () => void): () => void;
  /** Answers a getCharacterState command received through onFunctionCall. */
  replyCharacterState(
    requestId: string,
    state: CharacterStateSnapshot,
  ): Promise<OperationResult>;

  getSettings(): Promise<CharacterSettings>;
  setSettings(settings: CharacterSettingsUpdate): Promise<OperationResult>;

  getActiveExtensionCard(): Promise<string | null>;
  selectExtensionCard(slotId: string | null): Promise<OperationResult>;
  onActiveExtensionCardChanged(
    callback: (slotId: string | null) => void,
  ): () => void;

  getExtensionSlots(): Promise<SlotInfo[]>;
  getSlotState(target: SlotTarget): Promise<SerializedSlotState | null>;
  retryExtension(id: string): Promise<OperationResult>;
  getDiscoveredExtensions(): Promise<ExtensionInfo[]>;
  getDisabledExtensions(): Promise<string[]>;
  setDisabledExtensions(extensionIds: string[]): Promise<OperationResult>;
  onSlotStateChanged(callback: (event: SlotChangeEvent) => void): () => void;
  onExtensionSlotsChanged(callback: () => void): () => void;
  /** The name of an extension that is off because it kept stopping. */
  getStoppedExtension(): Promise<string | null>;
  onStoppedExtensionChanged(
    callback: (name: string | null) => void,
  ): () => void;
  executeSlotAction(
    target: SlotTarget,
    request: SlotActionRequest,
  ): Promise<OperationResult>;

  getOAuthState(extensionId: string): Promise<OAuthState | null>;
  startOAuthFlow(extensionId: string): Promise<OperationResult>;
  disconnectOAuth(extensionId: string): Promise<OperationResult>;
  onOAuthConnected(callback: (event: OAuthConnectedEvent) => void): () => void;
  onOAuthFailed(callback: (event: OAuthFailedEvent) => void): () => void;
  getConfigStatus(extensionId: string): Promise<ExtensionConfigStatus | null>;
  getConfigSchema(extensionId: string): Promise<ConfigSchema | null>;
  setConfigValues(
    extensionId: string,
    values: Record<string, string | number | boolean>,
  ): Promise<OperationResult>;

  getExtensionMarketplace(): Promise<MarketplaceExtension[]>;
  installMarketplaceExtension(
    selection: MarketplaceSelection,
  ): Promise<InstallResult>;
  installExtensionFromGitHub(repoUrl: string): Promise<InstallResult>;
  uninstallExtension(extensionId: string): Promise<OperationResult>;
  getUserInstalledExtensions(): Promise<InstalledExtension[]>;
  checkExtensionUpdates(): Promise<UpdateCheckResult[]>;
  updateExtension(extensionId: string, digest?: string): Promise<InstallResult>;
}

/** Keys mirror the preload API. The wire names stay stable across refactors. */
export const IPC_CHANNELS = {
  getAppUpdate: "updates:status",
  onAppUpdateChanged: "updates:changed",
  checkAppUpdate: "updates:check",
  applyAppUpdate: "updates:apply",
  getHostPresentation: "host:presentation",
  onHostPresentationChanged: "host:presentation-changed",
  getNotificationsBlocked: "notifications:blocked",
  onNotificationsBlockedChanged: "notifications:blocked-changed",
  refreshConnectivity: "host:refresh-connectivity",
  getToolActivity: "chat:get-tool-activity",
  onToolActivityChanged: "chat:tool-activity-changed",
  getExperience: "experience:get",
  beginExperience: "experience:begin",
  saveProfile: "experience:save-profile",
  onExperienceChanged: "experience:changed",
  onCharacterReaction: "experience:reaction",
  searchConnectionCatalog: "connections:search-catalog",
  getConnections: "connections:list",
  saveConnection: "connections:save",
  connectConnection: "connections:connect",
  disconnectConnection: "connections:disconnect",
  setConnectionEnabled: "connections:set-enabled",
  removeConnection: "connections:remove",
  resetConnectionApprovals: "connections:reset-approvals",
  onConnectionsChanged: "connections:changed",
  getScheduledActions: "schedule:list",
  cancelScheduledAction: "schedule:cancel",
  onScheduledActionsChanged: "schedule:changed",
  getModelProviders: "auth:providers",
  selectModelProvider: "auth:select-provider",
  hasApiKey: "auth:has-key",
  setApiKey: "auth:set-key",
  validateApiKey: "auth:validate-key",
  clearApiKey: "auth:clear-key",
  openExternal: "shell:open-external",
  sendMessage: "chat:send-message",
  answerQuestion: "chat:answer-question",
  cancelMessage: "chat:cancel-message",
  addAttachment: "chat:add-attachment",
  discardAttachment: "chat:discard-attachment",
  getAttachmentPreview: "chat:get-attachment-preview",
  searchReferences: "chat:search-references",
  getConversation: "chat:get-conversation",
  clearConversation: "chat:clear-conversation",
  onStreamingText: "chat:streaming-text",
  onConversationChanged: "chat:conversation-changed",
  getConversationView: "chat:get-view",
  executeViewAction: "chat:execute-view-action",
  onConversationViewChanged: "chat:view-changed",
  openConversationApp: "chat:open-app",
  callAppTool: "chat:call-app-tool",
  readAppResource: "chat:read-app-resource",
  updateAppContext: "chat:update-app-context",
  onFunctionCall: "chat:function-call",
  replyCharacterState: "character:state-reply",
  onStreamEnd: "chat:stream-end",
  getSettings: "settings:get",
  setSettings: "settings:set",
  getActiveExtensionCard: "cards:get-active",
  selectExtensionCard: "cards:select",
  onActiveExtensionCardChanged: "cards:changed",
  getExtensionSlots: "extensions:get-slots",
  getSlotState: "extensions:get-slot-state",
  retryExtension: "extensions:retry",
  getDiscoveredExtensions: "extensions:get-discovered",
  getDisabledExtensions: "extensions:get-disabled",
  setDisabledExtensions: "extensions:set-disabled",
  onSlotStateChanged: "extensions:slot-state-changed",
  onExtensionSlotsChanged: "extensions:slots-changed",
  getStoppedExtension: "extensions:stopped",
  onStoppedExtensionChanged: "extensions:stopped-changed",
  executeSlotAction: "extensions:execute-slot-action",
  getOAuthState: "extensions:oauth-get-state",
  startOAuthFlow: "extensions:oauth-start-flow",
  disconnectOAuth: "extensions:oauth-disconnect",
  onOAuthConnected: "extensions:oauth-connected",
  onOAuthFailed: "extensions:oauth-failed",
  getConfigStatus: "extensions:config-get-status",
  getConfigSchema: "extensions:config-get-schema",
  setConfigValues: "extensions:config-set-values",
  getExtensionMarketplace: "extensions:marketplace",
  installMarketplaceExtension: "extensions:install-marketplace",
  installExtensionFromGitHub: "extensions:install-from-github",
  uninstallExtension: "extensions:uninstall",
  getUserInstalledExtensions: "extensions:get-user-installed",
  checkExtensionUpdates: "extensions:check-updates",
  updateExtension: "extensions:update",
} as const satisfies Record<keyof ElectronAPI, string>;

/** Outside the window's API: gives an extension's page its connection to the app. */
export const EXTENSION_CONNECT_CHANNEL = "extensions:connect";

type Channels = typeof IPC_CHANNELS;
type Requests = {
  [
    K in keyof ElectronAPI as ReturnType<
      ElectronAPI[K]
    > extends Promise<unknown>
      ? Channels[K]
      : never
  ]: ElectronAPI[K];
};
type Events = {
  [
    K in keyof ElectronAPI as ReturnType<ElectronAPI[K]> extends () => void
      ? Channels[K]
      : never
  ]: Parameters<ElectronAPI[K]>[0];
};

export type RequestChannel = keyof Requests;
export type RequestArgs<C extends RequestChannel> = Parameters<Requests[C]>;
export type RequestResult<C extends RequestChannel> = Awaited<
  ReturnType<Requests[C]>
>;
export type EventChannel = keyof Events;
export type EventArgs<C extends EventChannel> = Parameters<Events[C]>;
