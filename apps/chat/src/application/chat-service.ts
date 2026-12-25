import {
  isEmptyDraft,
  type ChatDraft,
  type ConversationItem,
  type RetryReply,
} from "../../shared/conversation";
import type { InputResponse, InputTarget } from "../../shared/tool-input";
import type {
  CharacterThemeId,
  CharacterVariantId,
} from "../../shared/character";
import {
  getVisibleItems,
  type ChatMessage,
  type SentMaterials,
} from "../domain/chat";
import type { ChatSettings } from "../domain/settings";
import type { ChatGateway, ChatSendResult } from "./ports/chat-gateway";

export interface ChatSnapshot {
  settings: ChatSettings;
  visibleItems: ConversationItem[];
  /** The conversation is in place, so anything added later is new. */
  isReady: boolean;
  isStreaming: boolean;
  isLoading: boolean;
  error: string | null;
}

export class ChatService {
  private items: ConversationItem[] = [];
  /** On screen from the moment it is sent. Saving can wait for other work. */
  private sentMessage: ChatMessage | null = null;
  private streamingMessage: ChatMessage | null = null;
  private readonly settingsVersions: Record<keyof ChatSettings, number> = {
    theme: 0,
    variant: 0,
  };
  private snapshot: ChatSnapshot;
  private readonly listeners = new Set<() => void>();
  private activeSend: symbol | null = null;
  private unsubscribeStreaming: (() => void) | null = null;

  private readonly gateway: ChatGateway;

  constructor(gateway: ChatGateway, initialSettings: ChatSettings) {
    this.gateway = gateway;
    this.snapshot = {
      settings: initialSettings,
      visibleItems: [],
      isReady: false,
      isStreaming: false,
      isLoading: false,
      error: null,
    };
  }

  readonly getSnapshot = (): ChatSnapshot => this.snapshot;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Loads the chat and follows it for as long as the window is open. */
  async start(): Promise<void> {
    this.unsubscribeStreaming?.();
    this.unsubscribeStreaming = this.gateway.subscribeToStreaming({
      onText: (text, messageId) => {
        this.streamingMessage = {
          id: messageId,
          role: "assistant",
          content:
            (this.streamingMessage?.id === messageId
              ? this.streamingMessage.content
              : "") + text,
        };
        // A window that reloaded did not start this reply, but can stop it.
        this.publish({ isLoading: true, isStreaming: true });
      },
      onStreamEnd: () => this.finishStream(),
      onConversationChanged: (conversation) => {
        this.items = conversation;
        const hadStreamingContent = this.streamingMessage !== null;
        this.dropStreamingContentIfPersisted();
        this.publish({
          isReady: true,
          ...(hadStreamingContent &&
            !this.streamingMessage && { isStreaming: false }),
        });
      },
    });
    try {
      await this.hydrate();
    } catch (error) {
      this.reportError(error);
    }
  }

  stop(): void {
    this.unsubscribeStreaming?.();
    this.unsubscribeStreaming = null;
    this.listeners.clear();
  }

  readonly sendMessage = async (
    message: ChatDraft | RetryReply,
    materials: SentMaterials = {},
  ): Promise<ChatSendResult> => {
    if ("content" in message && isEmptyDraft(message))
      return { success: false, error: "Message is empty" };
    const id = globalThis.crypto.randomUUID();
    const result =
      "content" in message
        ? await this.runTurn(
            () => this.gateway.sendMessage({ ...message, id }),
            { id, role: "user", content: message.content, ...materials },
          )
        : await this.runTurn(() => this.gateway.sendMessage(message));
    if (!result.success && !this.snapshot.isLoading)
      this.publish({ error: result.error });
    return result;
  };

  /** Rejects when the answer was not saved. A later failure is a chat error. */
  readonly answerQuestion = async (
    target: InputTarget,
    response: InputResponse,
  ): Promise<void> => {
    const result = await this.runTurn(() =>
      this.gateway.answerQuestion(target, response),
    );
    if (result.success) return;
    if (!result.saved) throw new Error(result.error);
    this.publish({ error: result.error });
  };

  /** Follow one reply from the user's action until it finishes. */
  private async runTurn(
    start: () => Promise<ChatSendResult>,
    sentMessage: ChatMessage | null = null,
  ): Promise<ChatSendResult> {
    if (this.snapshot.isLoading) {
      return { success: false, error: "Already processing" };
    }

    const send = Symbol("chat turn");
    this.activeSend = send;
    this.sentMessage = sentMessage;
    this.streamingMessage = null;
    this.publish({ isLoading: true, isStreaming: true, error: null });

    let result: ChatSendResult;
    try {
      result = await start();
    } catch (error) {
      result = { success: false, error: this.getErrorMessage(error) };
    }
    if (this.activeSend !== send) return result;
    this.activeSend = null;
    this.sentMessage = null;
    if (!result.success) this.streamingMessage = null;
    this.finishStream();
    return result;
  }

  readonly stopStreaming = async (): Promise<void> => {
    if (!this.snapshot.isLoading) return;
    try {
      await this.gateway.cancelMessage();
    } catch (error) {
      this.reportError(error);
    }
  };

  readonly changeTheme = async (theme: CharacterThemeId): Promise<boolean> => {
    try {
      await this.gateway.persistSettings({ theme });
      this.settingsVersions.theme += 1;
      this.publish({
        settings: { ...this.snapshot.settings, theme },
        error: null,
      });
      return true;
    } catch (error) {
      this.reportError(error);
      return false;
    }
  };

  readonly changeVariant = async (
    variant: CharacterVariantId,
  ): Promise<boolean> => {
    try {
      await this.gateway.persistSettings({ variant });
      this.settingsVersions.variant += 1;
      this.publish({
        settings: { ...this.snapshot.settings, variant },
        error: null,
      });
      return true;
    } catch (error) {
      this.reportError(error);
      return false;
    }
  };

  readonly clearError = (): void => {
    this.publish({ error: null });
  };

  readonly clearConversation = async (): Promise<boolean> => {
    try {
      await this.gateway.clearConversation();
      this.items = [];
      this.streamingMessage = null;
      this.publish({ isReady: true, error: null });
      return true;
    } catch (error) {
      this.reportError(error);
      return false;
    }
  };

  readonly onFunctionCall = (
    callback: (name: string, args: Record<string, unknown>) => void,
  ): (() => void) => this.gateway.onFunctionCall(callback);

  private async hydrate(): Promise<void> {
    const settingsVersions = { ...this.settingsVersions };
    const [settings, items] = await Promise.all([
      this.gateway.fetchSettings(),
      this.gateway.fetchConversation(),
    ]);
    // Anything that changed the conversation in the meantime is newer.
    if (!this.snapshot.isReady) {
      this.items = items;
      this.dropStreamingContentIfPersisted();
    }
    this.publish({
      isReady: true,
      settings: {
        theme:
          settingsVersions.theme === this.settingsVersions.theme
            ? settings.theme
            : this.snapshot.settings.theme,
        variant:
          settingsVersions.variant === this.settingsVersions.variant
            ? settings.variant
            : this.snapshot.settings.variant,
      },
    });
  }

  private finishStream(): void {
    // Keep the streamed text on screen: the persisted conversation arrives
    // in a separate event, and clearing here would blank the bubble for a
    // frame and replay its entrance animation.
    this.dropStreamingContentIfPersisted();
    this.publish({ isLoading: false, isStreaming: false });
  }

  /**
   * Once the persisted conversation contains the streamed reply, the
   * synthetic streaming bubble is redundant — drop it so the two never
   * render together and the handoff is invisible.
   */
  private dropStreamingContentIfPersisted(): void {
    const streamingMessage = this.streamingMessage;
    if (
      streamingMessage &&
      this.items.some((item) => item.id === streamingMessage.id)
    ) {
      this.streamingMessage = null;
    }
  }

  private publish(update: Partial<ChatSnapshot> = {}): void {
    this.snapshot = {
      ...this.snapshot,
      ...update,
      visibleItems: getVisibleItems(
        this.items,
        this.sentMessage,
        this.streamingMessage,
      ),
    };
    for (const listener of this.listeners) listener();
  }

  private reportError(error: unknown): void {
    this.publish({ error: this.getErrorMessage(error) });
  }

  private getErrorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
