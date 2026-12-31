import { contextBridge, ipcRenderer } from "electron";
import {
  IPC_CHANNELS,
  type ElectronAPI,
  type EventArgs,
  type EventChannel,
  type RequestArgs,
  type RequestChannel,
  type RequestResult,
} from "../shared/ipc.js";

/** What Electron puts in front of a handler's own error message. */
const INVOKE_PREFIX = /^Error invoking remote method '[^']*': (?:\w*Error: )?/u;

function request<C extends RequestChannel>(channel: C) {
  return async (...args: RequestArgs<C>): Promise<RequestResult<C>> => {
    try {
      return await ipcRenderer.invoke(channel, ...args);
    } catch (error) {
      // Screens show this message, so leave out the channel name.
      throw error instanceof Error
        ? new Error(error.message.replace(INVOKE_PREFIX, ""))
        : error;
    }
  };
}

function subscribe<C extends EventChannel>(channel: C) {
  return (callback: (...args: EventArgs<C>) => void) => {
    // Never expose Electron's event or its sender through the context bridge.
    const listener = (
      _event: Electron.IpcRendererEvent,
      ...args: EventArgs<C>
    ) => callback(...args);
    ipcRenderer.on(channel, listener);
    return () => {
      ipcRenderer.removeListener(channel, listener);
    };
  };
}

contextBridge.exposeInMainWorld("electronAPI", {
  getHostPresentation: request(IPC_CHANNELS.getHostPresentation),
  onHostPresentationChanged: subscribe(IPC_CHANNELS.onHostPresentationChanged),
  getAppUpdate: request(IPC_CHANNELS.getAppUpdate),
  onAppUpdateChanged: subscribe(IPC_CHANNELS.onAppUpdateChanged),
  checkAppUpdate: request(IPC_CHANNELS.checkAppUpdate),
  applyAppUpdate: request(IPC_CHANNELS.applyAppUpdate),
  getNotificationsBlocked: request(IPC_CHANNELS.getNotificationsBlocked),
  onNotificationsBlockedChanged: subscribe(
    IPC_CHANNELS.onNotificationsBlockedChanged,
  ),
  refreshConnectivity: request(IPC_CHANNELS.refreshConnectivity),
  getToolActivity: request(IPC_CHANNELS.getToolActivity),
  onToolActivityChanged: subscribe(IPC_CHANNELS.onToolActivityChanged),
  getExperience: request(IPC_CHANNELS.getExperience),
  beginExperience: request(IPC_CHANNELS.beginExperience),
  saveProfile: request(IPC_CHANNELS.saveProfile),
  onExperienceChanged: subscribe(IPC_CHANNELS.onExperienceChanged),
  onCharacterReaction: subscribe(IPC_CHANNELS.onCharacterReaction),
  searchConnectionCatalog: request(IPC_CHANNELS.searchConnectionCatalog),
  getConnections: request(IPC_CHANNELS.getConnections),
  saveConnection: request(IPC_CHANNELS.saveConnection),
  connectConnection: request(IPC_CHANNELS.connectConnection),
  disconnectConnection: request(IPC_CHANNELS.disconnectConnection),
  setConnectionEnabled: request(IPC_CHANNELS.setConnectionEnabled),
  removeConnection: request(IPC_CHANNELS.removeConnection),
  resetConnectionApprovals: request(IPC_CHANNELS.resetConnectionApprovals),
  onConnectionsChanged: subscribe(IPC_CHANNELS.onConnectionsChanged),
  getScheduledActions: request(IPC_CHANNELS.getScheduledActions),
  cancelScheduledAction: request(IPC_CHANNELS.cancelScheduledAction),
  onScheduledActionsChanged: subscribe(IPC_CHANNELS.onScheduledActionsChanged),
  getModelProviders: request(IPC_CHANNELS.getModelProviders),
  selectModelProvider: request(IPC_CHANNELS.selectModelProvider),
  hasApiKey: request(IPC_CHANNELS.hasApiKey),
  setApiKey: request(IPC_CHANNELS.setApiKey),
  validateApiKey: request(IPC_CHANNELS.validateApiKey),
  clearApiKey: request(IPC_CHANNELS.clearApiKey),
  openExternal: request(IPC_CHANNELS.openExternal),
  sendMessage: request(IPC_CHANNELS.sendMessage),
  answerQuestion: request(IPC_CHANNELS.answerQuestion),
  cancelMessage: request(IPC_CHANNELS.cancelMessage),
  addAttachment: request(IPC_CHANNELS.addAttachment),
  discardAttachment: request(IPC_CHANNELS.discardAttachment),
  getAttachmentPreview: request(IPC_CHANNELS.getAttachmentPreview),
  searchReferences: request(IPC_CHANNELS.searchReferences),
  getConversation: request(IPC_CHANNELS.getConversation),
  clearConversation: request(IPC_CHANNELS.clearConversation),
  onStreamingText: subscribe(IPC_CHANNELS.onStreamingText),
  onConversationChanged: subscribe(IPC_CHANNELS.onConversationChanged),
  getConversationView: request(IPC_CHANNELS.getConversationView),
  executeViewAction: request(IPC_CHANNELS.executeViewAction),
  onConversationViewChanged: subscribe(IPC_CHANNELS.onConversationViewChanged),
  openConversationApp: request(IPC_CHANNELS.openConversationApp),
  callAppTool: request(IPC_CHANNELS.callAppTool),
  readAppResource: request(IPC_CHANNELS.readAppResource),
  updateAppContext: request(IPC_CHANNELS.updateAppContext),
  onFunctionCall: subscribe(IPC_CHANNELS.onFunctionCall),
  replyCharacterState: request(IPC_CHANNELS.replyCharacterState),
  onStreamEnd: subscribe(IPC_CHANNELS.onStreamEnd),
  getSettings: request(IPC_CHANNELS.getSettings),
  setSettings: request(IPC_CHANNELS.setSettings),
  getActiveExtensionCard: request(IPC_CHANNELS.getActiveExtensionCard),
  selectExtensionCard: request(IPC_CHANNELS.selectExtensionCard),
  onActiveExtensionCardChanged: subscribe(
    IPC_CHANNELS.onActiveExtensionCardChanged,
  ),
  getExtensionSlots: request(IPC_CHANNELS.getExtensionSlots),
  getSlotState: request(IPC_CHANNELS.getSlotState),
  retryExtension: request(IPC_CHANNELS.retryExtension),
  getDiscoveredExtensions: request(IPC_CHANNELS.getDiscoveredExtensions),
  getDisabledExtensions: request(IPC_CHANNELS.getDisabledExtensions),
  setDisabledExtensions: request(IPC_CHANNELS.setDisabledExtensions),
  onSlotStateChanged: subscribe(IPC_CHANNELS.onSlotStateChanged),
  onExtensionSlotsChanged: subscribe(IPC_CHANNELS.onExtensionSlotsChanged),
  executeSlotAction: request(IPC_CHANNELS.executeSlotAction),
  getOAuthState: request(IPC_CHANNELS.getOAuthState),
  startOAuthFlow: request(IPC_CHANNELS.startOAuthFlow),
  disconnectOAuth: request(IPC_CHANNELS.disconnectOAuth),
  onOAuthConnected: subscribe(IPC_CHANNELS.onOAuthConnected),
  onOAuthFailed: subscribe(IPC_CHANNELS.onOAuthFailed),
  getStoppedExtension: request(IPC_CHANNELS.getStoppedExtension),
  onStoppedExtensionChanged: subscribe(IPC_CHANNELS.onStoppedExtensionChanged),
  getConfigStatus: request(IPC_CHANNELS.getConfigStatus),
  getConfigSchema: request(IPC_CHANNELS.getConfigSchema),
  setConfigValues: request(IPC_CHANNELS.setConfigValues),
  getExtensionMarketplace: request(IPC_CHANNELS.getExtensionMarketplace),
  installMarketplaceExtension: request(
    IPC_CHANNELS.installMarketplaceExtension,
  ),
  installExtensionFromGitHub: request(IPC_CHANNELS.installExtensionFromGitHub),
  uninstallExtension: request(IPC_CHANNELS.uninstallExtension),
  getUserInstalledExtensions: request(IPC_CHANNELS.getUserInstalledExtensions),
  checkExtensionUpdates: request(IPC_CHANNELS.checkExtensionUpdates),
  updateExtension: request(IPC_CHANNELS.updateExtension),
} satisfies ElectronAPI);
