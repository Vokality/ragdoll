import type { HostPresentation } from "../../shared/host-presentation.js";
import type { AppUpdate } from "../../shared/app-update.js";
import type { CharacterReaction } from "../../shared/profile.js";
import type {
  ConversationItem,
  ConversationViewChange,
} from "../../shared/conversation.js";
import type {
  OAuthConnectedEvent,
  OAuthFailedEvent,
  SlotChangeEvent,
  ToolActivity,
} from "../../shared/extensions.js";
import {
  IPC_CHANNELS,
  type EventChannel,
  type EventArgs,
} from "../../shared/ipc.js";
import type { BrowserWindow } from "electron";
import { sendRendererEvent } from "./send-renderer-event.js";

export class RendererEventService {
  private window: BrowserWindow | null = null;

  attach(window: BrowserWindow): void {
    this.window = window;
  }

  detach(window: BrowserWindow): void {
    if (this.window === window) this.window = null;
  }

  presentationChanged(value: HostPresentation) {
    this.send(IPC_CHANNELS.onHostPresentationChanged, value);
  }

  appUpdateChanged(state: AppUpdate) {
    this.send(IPC_CHANNELS.onAppUpdateChanged, state);
  }

  notificationsBlockedChanged(blocked: boolean): void {
    this.send(IPC_CHANNELS.onNotificationsBlockedChanged, blocked);
  }

  toolActivityChanged(activity: ToolActivity | null): void {
    this.send(IPC_CHANNELS.onToolActivityChanged, activity);
  }

  experienceChanged(): void {
    this.send(IPC_CHANNELS.onExperienceChanged);
  }
  characterReaction(reaction: CharacterReaction): void {
    this.send(IPC_CHANNELS.onCharacterReaction, reaction);
  }

  functionCall(name: string, args: Record<string, unknown>): void {
    this.send(IPC_CHANNELS.onFunctionCall, name, args);
  }

  conversationChanged(conversation: ConversationItem[]): void {
    this.send(IPC_CHANNELS.onConversationChanged, conversation);
  }

  conversationViewChanged(change: ConversationViewChange): void {
    this.send(IPC_CHANNELS.onConversationViewChanged, change);
  }

  slotStateChanged(event: SlotChangeEvent): void {
    this.send(IPC_CHANNELS.onSlotStateChanged, event);
  }

  activeCardChanged(slotId: string | null): void {
    this.send(IPC_CHANNELS.onActiveExtensionCardChanged, slotId);
  }

  connectionsChanged(): void {
    this.send(IPC_CHANNELS.onConnectionsChanged);
  }

  scheduledActionsChanged(): void {
    this.send(IPC_CHANNELS.onScheduledActionsChanged);
  }

  slotsChanged(): void {
    this.send(IPC_CHANNELS.onExtensionSlotsChanged);
  }

  stoppedExtensionChanged(name: string | null): void {
    this.send(IPC_CHANNELS.onStoppedExtensionChanged, name);
  }

  oauthConnected(event: OAuthConnectedEvent): void {
    this.send(IPC_CHANNELS.onOAuthConnected, event);
  }

  oauthFailed(event: OAuthFailedEvent): void {
    this.send(IPC_CHANNELS.onOAuthFailed, event);
  }

  private send<C extends EventChannel>(
    channel: C,
    ...args: EventArgs<C>
  ): void {
    const window = this.getLiveWindow();
    if (window) sendRendererEvent(window.webContents, channel, ...args);
  }

  private getLiveWindow(): BrowserWindow | null {
    if (!this.window || this.window.isDestroyed()) return null;
    return this.window;
  }
}
