import type { ConversationItem } from "../../shared/conversation";
import type { ElectronAPI } from "../../shared/ipc";
import type {
  ChatGateway,
  StreamingHandlers,
} from "../application/ports/chat-gateway";
import type { ChatSettings } from "../domain/settings";

async function requireSuccess(
  operation: ReturnType<
    ElectronAPI["clearConversation" | "setSettings" | "cancelMessage"]
  >,
): Promise<void> {
  const result = await operation;
  if (!result.success) throw new Error(result.error);
}

export function createElectronChatGateway(api: ElectronAPI): ChatGateway {
  return {
    async fetchSettings(): Promise<ChatSettings> {
      return api.getSettings();
    },
    async persistSettings(settings: Partial<ChatSettings>): Promise<void> {
      await requireSuccess(api.setSettings(settings));
    },
    async fetchConversation(): Promise<ConversationItem[]> {
      return api.getConversation();
    },
    async clearConversation(): Promise<void> {
      await requireSuccess(api.clearConversation());
    },
    async sendMessage(message) {
      return api.sendMessage(message);
    },
    async answerQuestion(target, response) {
      return api.answerQuestion(target, response);
    },
    async cancelMessage() {
      await requireSuccess(api.cancelMessage());
    },
    subscribeToStreaming({
      onText,
      onStreamEnd,
      onConversationChanged,
    }: StreamingHandlers) {
      const unsubText = api.onStreamingText(onText);
      const unsubEnd = api.onStreamEnd(onStreamEnd);
      const unsubConversation = api.onConversationChanged(
        onConversationChanged,
      );
      return () => {
        unsubText();
        unsubEnd();
        unsubConversation();
      };
    },
    onFunctionCall(callback) {
      return api.onFunctionCall(callback);
    },
  };
}
