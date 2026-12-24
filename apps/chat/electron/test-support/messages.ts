import type { NewMessage } from "../../shared/conversation.js";
import type { AttachmentReader } from "../services/message-content.js";
import type { MessageMaterials } from "../services/message-material-service.js";

export function textDraft(content: string): NewMessage {
  return {
    id: crypto.randomUUID(),
    content,
    attachmentIds: [],
    references: [],
  };
}

export const noMaterials: MessageMaterials = {
  collect: async () => ({}),
  sent: () => undefined,
  retain: async () => undefined,
};

export const noAttachments: AttachmentReader = { read: async () => null };
