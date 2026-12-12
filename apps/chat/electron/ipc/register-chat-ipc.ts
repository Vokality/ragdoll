import { IPC_CHANNELS } from "../../shared/ipc.js";
import { chatRequestSchema } from "../../shared/conversation.js";
import type { ToolActivityService } from "../services/tool-activity-service.js";
import type { ChatApplicationService } from "../services/chat-application-service.js";
import type { IpcRegistrar } from "./registrar.js";
import { sendRendererEvent } from "../services/send-renderer-event.js";

export function registerChatIpc(
  ipc: IpcRegistrar,
  chat: ChatApplicationService,
  activity: ToolActivityService,
): void {
  ipc.handle(IPC_CHANNELS.getToolActivity, () => activity.snapshot());
  ipc.handle(IPC_CHANNELS.getConversation, () => chat.getConversation());
  ipc.handle(IPC_CHANNELS.clearConversation, () => chat.clearConversation());
  ipc.handle(IPC_CHANNELS.sendMessage, (event, message: unknown) =>
    chat.sendMessage(chatRequestSchema.parse(message), {
      streamingText: (text, messageId) =>
        sendRendererEvent(
          event.sender,
          IPC_CHANNELS.onStreamingText,
          text,
          messageId,
        ),
      streamEnded: () =>
        sendRendererEvent(event.sender, IPC_CHANNELS.onStreamEnd),
    }),
  );
  ipc.handle(IPC_CHANNELS.cancelMessage, () => chat.cancelActiveTurn());
}
