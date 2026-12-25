import type {
  ChatRequest,
  ChatSendResult,
  ConversationItem,
} from "../../../shared/conversation";
import type { InputResponse, InputTarget } from "../../../shared/tool-input";
import type { ChatSettings } from "../../domain/settings";

export interface StreamingHandlers {
  onText: (text: string, messageId: string) => void;
  onStreamEnd: () => void;
  onConversationChanged: (conversation: ConversationItem[]) => void;
}

export type { ChatSendResult };

export interface ChatGateway {
  fetchSettings(): Promise<ChatSettings>;
  persistSettings(settings: Partial<ChatSettings>): Promise<void>;
  fetchConversation(): Promise<ConversationItem[]>;
  clearConversation(): Promise<void>;
  sendMessage(message: ChatRequest): Promise<ChatSendResult>;
  answerQuestion(
    target: InputTarget,
    response: InputResponse,
  ): Promise<ChatSendResult>;
  cancelMessage(): Promise<void>;
  subscribeToStreaming(handlers: StreamingHandlers): () => void;
  onFunctionCall(
    callback: (name: string, args: Record<string, unknown>) => void,
  ): () => void;
}
