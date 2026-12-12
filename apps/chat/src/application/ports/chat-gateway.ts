import type { ChatRequest, ChatSendResult } from "../../../shared/conversation";
import type { ChatMessage } from "../../domain/chat";
import type { ChatSettings } from "../../domain/settings";

export interface StreamingHandlers {
  onText: (text: string, messageId: string) => void;
  onStreamEnd: () => void;
  onConversationChanged: (conversation: ChatMessage[]) => void;
}

export type { ChatSendResult };

export interface ChatGateway {
  fetchSettings(): Promise<ChatSettings>;
  persistSettings(settings: Partial<ChatSettings>): Promise<void>;
  fetchConversation(): Promise<ChatMessage[]>;
  clearConversation(): Promise<void>;
  sendMessage(message: ChatRequest): Promise<ChatSendResult>;
  cancelMessage(): Promise<void>;
  subscribeToStreaming(handlers: StreamingHandlers): () => void;
  onFunctionCall(
    callback: (name: string, args: Record<string, unknown>) => void,
  ): () => void;
}
