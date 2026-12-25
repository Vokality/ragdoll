import type { ChatDraft } from "../../shared/conversation.js";
import {
  isConversationMessage,
  type ConversationEntry,
  type ConversationMessage,
} from "../domain/conversation.js";
import type { AttachmentService } from "./attachment-service.js";
import type { ReferenceService } from "./reference-service.js";

export type MessageMaterial = Pick<
  ConversationMessage,
  "attachments" | "references"
>;

/** Turns what the user added to a draft into what its message keeps. */
export interface MessageMaterials {
  /** Rejects when something is gone, before anything is saved. */
  collect(draft: ChatDraft, signal: AbortSignal): Promise<MessageMaterial>;
  sent(draft: ChatDraft): void;
  /** Delete files that the conversation no longer uses. */
  retain(conversation: readonly ConversationEntry[]): Promise<void>;
}

export class MessageMaterialService implements MessageMaterials {
  private readonly attachments: Pick<
    AttachmentService,
    "getUnsent" | "markSent" | "retain"
  >;
  private readonly references: Pick<ReferenceService, "read">;

  constructor(
    attachments: Pick<AttachmentService, "getUnsent" | "markSent" | "retain">,
    references: Pick<ReferenceService, "read">,
  ) {
    this.attachments = attachments;
    this.references = references;
  }

  async collect(
    draft: ChatDraft,
    signal: AbortSignal,
  ): Promise<MessageMaterial> {
    const attachments = this.attachments.getUnsent(draft.attachmentIds);
    const references = await Promise.all(
      draft.references.map((target) => this.references.read(target, signal)),
    );
    return {
      ...(attachments.length ? { attachments } : {}),
      ...(references.length ? { references } : {}),
    };
  }

  sent({ attachmentIds }: ChatDraft): void {
    this.attachments.markSent(attachmentIds);
  }

  retain(conversation: readonly ConversationEntry[]): Promise<void> {
    return this.attachments.retain(
      conversation.flatMap((entry) =>
        isConversationMessage(entry)
          ? (entry.attachments ?? []).map(({ id }) => id)
          : [],
      ),
    );
  }
}
