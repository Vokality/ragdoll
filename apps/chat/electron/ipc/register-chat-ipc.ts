import { IPC_CHANNELS } from "../../shared/ipc.js";
import { chatRequestSchema } from "../../shared/conversation.js";
import {
  attachmentUploadSchema,
  referenceQuerySchema,
} from "../../shared/message-materials.js";
import {
  inputResponseSchema,
  inputTargetSchema,
} from "../../shared/tool-input.js";
import { slotActionRequestSchema } from "@vokality/ragdoll-extensions/slots";
import type { WebContents } from "electron";
import { z } from "zod";
import {
  appApprovalSchema,
  appContextSchema,
  appResourceUriSchema,
  appToolCallSchema,
} from "../../shared/conversation-app.js";
import type { ConversationAppService } from "../services/conversation-app-service.js";
import type { AttachmentService } from "../services/attachment-service.js";
import type { ReferenceService } from "../services/reference-service.js";
import type { ConversationViewService } from "../services/conversation-view-service.js";
import type { ToolActivityService } from "../services/tool-activity-service.js";
import type {
  ChatApplicationService,
  ChatEvents,
} from "../services/chat-application-service.js";
import type { IpcRegistrar } from "./registrar.js";
import { sendRendererEvent } from "../services/send-renderer-event.js";

const viewIdSchema = z.uuid();
const attachmentIdSchema = z.uuid();

function replyEvents(sender: WebContents): ChatEvents {
  return {
    streamingText: (text, messageId) =>
      sendRendererEvent(sender, IPC_CHANNELS.onStreamingText, text, messageId),
    streamEnded: () => sendRendererEvent(sender, IPC_CHANNELS.onStreamEnd),
  };
}

export function registerChatIpc(
  ipc: IpcRegistrar,
  chat: ChatApplicationService,
  activity: ToolActivityService,
  views: ConversationViewService,
  apps: ConversationAppService,
  attachments: AttachmentService,
  references: ReferenceService,
): void {
  ipc.handle(IPC_CHANNELS.getToolActivity, () => activity.snapshot());
  ipc.handle(IPC_CHANNELS.getConversation, () => chat.getConversation());
  ipc.handle(IPC_CHANNELS.clearConversation, () => chat.clearConversation());
  ipc.handle(IPC_CHANNELS.sendMessage, (event, message: unknown) =>
    chat.sendMessage(
      chatRequestSchema.parse(message),
      replyEvents(event.sender),
    ),
  );
  ipc.handle(
    IPC_CHANNELS.answerQuestion,
    (event, target: unknown, response: unknown) =>
      chat.answerQuestion(
        inputTargetSchema.parse(target),
        inputResponseSchema.parse(response),
        replyEvents(event.sender),
      ),
  );
  ipc.handle(IPC_CHANNELS.getConversationView, (_event, id: unknown) =>
    views.getState(viewIdSchema.parse(id)),
  );
  ipc.handle(
    IPC_CHANNELS.executeViewAction,
    (_event, id: unknown, request: unknown) =>
      views.execute(
        viewIdSchema.parse(id),
        slotActionRequestSchema.parse(request),
      ),
  );
  ipc.handle(IPC_CHANNELS.cancelMessage, () => chat.cancelActiveTurn());
  ipc.handle(IPC_CHANNELS.openConversationApp, (_event, id: unknown) =>
    apps.open(viewIdSchema.parse(id)),
  );
  ipc.handle(
    IPC_CHANNELS.callAppTool,
    (_event, id: unknown, call: unknown, approval: unknown) =>
      apps.callTool(
        viewIdSchema.parse(id),
        appToolCallSchema.parse(call),
        appApprovalSchema.optional().parse(approval),
      ),
  );
  ipc.handle(
    IPC_CHANNELS.readAppResource,
    (_event, id: unknown, uri: unknown) =>
      apps.readResource(
        viewIdSchema.parse(id),
        appResourceUriSchema.parse(uri),
      ),
  );
  ipc.handle(
    IPC_CHANNELS.updateAppContext,
    (_event, id: unknown, context: unknown) =>
      apps.updateContext(
        viewIdSchema.parse(id),
        appContextSchema.parse(context),
      ),
  );
  ipc.handle(IPC_CHANNELS.addAttachment, (_event, upload: unknown) =>
    attachments.add(attachmentUploadSchema.parse(upload)),
  );
  ipc.handle(IPC_CHANNELS.discardAttachment, (_event, id: unknown) =>
    attachments.discard(attachmentIdSchema.parse(id)),
  );
  ipc.handle(IPC_CHANNELS.getAttachmentPreview, (_event, id: unknown) =>
    attachments.preview(attachmentIdSchema.parse(id)),
  );
  ipc.handle(IPC_CHANNELS.searchReferences, (_event, query: unknown) =>
    references.search(referenceQuerySchema.parse(query)),
  );
}
