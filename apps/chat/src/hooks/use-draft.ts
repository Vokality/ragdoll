import { useRef, useState } from "react";
import { isEmptyDraft, type ChatDraft } from "../../shared/conversation";
import {
  MAX_ATTACHMENTS,
  MAX_REFERENCES,
  type Attachment,
  type ReferenceSuggestion,
} from "../../shared/message-materials";
import type { DraftMaterialService } from "../application/draft-material-service";

export type DraftMaterials = Pick<
  DraftMaterialService,
  "attach" | "discard" | "preview" | "search"
>;

interface Draft {
  text: string;
  attachments: Attachment[];
  references: ReferenceSuggestion[];
}

const EMPTY: Draft = { text: "", attachments: [], references: [] };

function toRequest({ text, attachments, references }: Draft): ChatDraft {
  return {
    content: text.trim(),
    attachmentIds: attachments.map(({ id }) => id),
    references: references.map(({ extensionId, providerId, itemId }) => ({
      extensionId,
      providerId,
      itemId,
    })),
  };
}

function isSameItem(a: ReferenceSuggestion, b: ReferenceSuggestion): boolean {
  return (
    a.extensionId === b.extensionId &&
    a.providerId === b.providerId &&
    a.itemId === b.itemId
  );
}

/** The message being written: its text, files and extension items. */
export function useDraft(
  materials: DraftMaterials,
  onSend: (draft: ChatDraft) => Promise<boolean>,
) {
  const [draft, setDraft] = useState(EMPTY);
  const [adding, setAdding] = useState<{ id: number; name: string }[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const nextId = useRef(0);
  const request = toRequest(draft);
  const canSend = !isEmptyDraft(request) && adding.length === 0;

  const attachFile = async (file: File) => {
    const id = nextId.current++;
    setAdding((files) => [...files, { id, name: file.name }]);
    try {
      const attachment = await materials.attach(file);
      setDraft((current) => ({
        ...current,
        attachments: [...current.attachments, attachment],
      }));
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      // Several files can be refused at once, each for its own reason.
      setProblem((current) => (current ? `${current} ${reason}` : reason));
    } finally {
      setAdding((files) => files.filter((entry) => entry.id !== id));
    }
  };

  return {
    ...draft,
    adding,
    problem,
    canSend,
    isEmpty: isEmptyDraft(request) && adding.length === 0,
    dismissProblem: () => setProblem(null),
    setText: (text: string) => setDraft((current) => ({ ...current, text })),
    attach(files: readonly File[]) {
      const room = MAX_ATTACHMENTS - draft.attachments.length - adding.length;
      setProblem(
        files.length > room
          ? `A message can have up to ${MAX_ATTACHMENTS} files.`
          : null,
      );
      for (const file of files.slice(0, Math.max(0, room)))
        void attachFile(file);
    },
    removeAttachment(id: string) {
      materials.discard(id);
      setProblem(null);
      setDraft((current) => ({
        ...current,
        attachments: current.attachments.filter((file) => file.id !== id),
      }));
    },
    /** False when the message already has as many items as it can. */
    addReference(item: ReferenceSuggestion): boolean {
      if (draft.references.some((entry) => isSameItem(entry, item)))
        return true;
      if (draft.references.length >= MAX_REFERENCES) {
        setProblem(`A message can mention up to ${MAX_REFERENCES} items.`);
        return false;
      }
      setDraft((current) => ({
        ...current,
        references: [...current.references, item],
      }));
      return true;
    },
    removeReference(item: ReferenceSuggestion) {
      setDraft((current) => ({
        ...current,
        references: current.references.filter(
          (entry) => !isSameItem(entry, item),
        ),
      }));
    },
    async send() {
      setDraft(EMPTY);
      setProblem(null);
      if (await onSend(request)) return;
      // Give the message back, unless the user already started another one.
      setDraft((current) => {
        if (isEmptyDraft(toRequest(current))) return draft;
        return {
          ...current,
          attachments: [...draft.attachments, ...current.attachments].slice(
            0,
            MAX_ATTACHMENTS,
          ),
        };
      });
    },
  };
}
