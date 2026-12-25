import {
  useSlotState,
  type ExtensionUISlot,
} from "@vokality/ragdoll-extensions/ui";
import { Button, IconButton } from "./ui/button";
import { FilePickerButton } from "./ui/file-picker-button";
import { Icon } from "./ui/icons";
import { Textarea } from "./ui/input";
import { Notice } from "./ui/notice";
import type { SentMaterials } from "../domain/chat";
import { DraftMaterialList } from "./draft-materials";
import { MentionPopover } from "./mention-popover";
import {
  memo,
  useLayoutEffect,
  useImperativeHandle,
  type Ref,
  useState,
  useRef,
  useEffect,
  type ClipboardEvent,
  type CSSProperties,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import type { ChatDraft } from "../../shared/conversation";
import type { ReferenceSuggestion } from "../../shared/message-materials";
import { completeMention } from "../domain/mention";
import { useDraft, type DraftMaterials } from "../hooks/use-draft";
import { useMentions } from "../hooks/use-mentions";
import { composerFocusShortcutLabel } from "../platform";

export interface DraftEditor {
  focus(): void;
  /** False when the user is already writing something else. */
  prepare(prompt: string): boolean;
}
function CardDraft({
  slot,
  prepare,
}: {
  slot: ExtensionUISlot;
  prepare: DraftEditor["prepare"];
}) {
  const { panel } = useSlotState(slot);
  if (!panel.draft) return null;
  const { label, prompt } = panel.draft;
  return (
    <Button
      className="card-draft"
      variant="plain"
      title="Prepare a message to edit"
      onClick={() => prepare(prompt)}
    >
      {label}
    </Button>
  );
}
interface ChatInputProps {
  ref?: Ref<DraftEditor>;
  activeSlot?: ExtensionUISlot | null;
  materials: DraftMaterials;
  /** True once the host has saved the question, even if the reply fails. */
  onSend: (draft: ChatDraft, materials: SentMaterials) => Promise<boolean>;
  /** Interrupts the in-flight response. */
  onStop: () => void;
  isBusy: boolean;
  placeholder: string;
}

export const ChatInput = memo(function ChatInput({
  ref,
  activeSlot,
  materials,
  onSend,
  onStop,
  isBusy,
  placeholder,
}: ChatInputProps) {
  const draft = useDraft(materials, onSend);
  const [caret, setCaret] = useState(0);
  const [dropping, setDropping] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  // Where to put the caret once the next text is on screen.
  const nextCaretRef = useRef<number | null>(null);
  const mentions = useMentions(draft.text, caret, materials.search);
  const hasOptions = mentions !== null && mentions.items.length > 0;

  function prepare(prompt: string) {
    if (draft.text) return false;
    draft.setText(prompt);
    const input = textareaRef.current;
    input?.focus();
    nextCaretRef.current = prompt.length;
    return true;
  }
  useImperativeHandle(ref, () => ({
    prepare,
    focus: () => textareaRef.current?.focus(),
  }));

  // Auto-focus on mount
  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  // Cmd/Ctrl+K focuses the composer from anywhere
  useEffect(() => {
    const handleShortcut = (event: globalThis.KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "k") {
        event.preventDefault();
        textareaRef.current?.focus();
      }
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, []);

  // Auto-resize textarea
  useLayoutEffect(() => {
    const textarea = textareaRef.current;
    if (textarea) {
      textarea.style.height = "auto";
      textarea.style.height = `${Math.min(textarea.scrollHeight, 120)}px`;
      if (nextCaretRef.current !== null) {
        textarea.setSelectionRange(nextCaretRef.current, nextCaretRef.current);
        nextCaretRef.current = null;
      }
    }
  }, [draft.text]);

  const handleSubmit = (e?: FormEvent) => {
    e?.preventDefault();
    if (!draft.canSend || isBusy) return;
    textareaRef.current?.focus();
    void draft.send();
  };

  const mentionItem = (item: ReferenceSuggestion) => {
    if (!mentions || !draft.addReference(item)) return;
    const completed = completeMention(draft.text, mentions.mention, item.title);
    nextCaretRef.current = completed.caret;
    draft.setText(completed.text);
    setCaret(completed.caret);
    textareaRef.current?.focus();
  };

  /** True when the key belonged to the open list of items. */
  const handleMentionKey = (key: string): boolean => {
    if (!mentions) return false;
    if (key === "Escape") {
      mentions.dismiss();
      return true;
    }
    if (!hasOptions) return false;
    if (key === "ArrowDown") mentions.setActiveIndex(mentions.activeIndex + 1);
    else if (key === "ArrowUp")
      mentions.setActiveIndex(mentions.activeIndex - 1);
    else if (key === "Enter" || key === "Tab") {
      const item = mentions.items[mentions.activeIndex];
      if (item) mentionItem(item);
    } else return false;
    return true;
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (!e.shiftKey && handleMentionKey(e.key)) {
      e.preventDefault();
      return;
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const attach = (files: File[]) => {
    if (files.length) draft.attach(files);
    textareaRef.current?.focus();
  };

  const handlePaste = (e: ClipboardEvent) => {
    // Copied text can carry a picture of itself. The text is what was meant.
    if (
      !e.clipboardData.files.length ||
      e.clipboardData.types.includes("text/plain")
    )
      return;
    e.preventDefault();
    attach([...e.clipboardData.files]);
  };

  const handleDragOver = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    setDropping(true);
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="chat-input-form"
      style={styles.form}
      data-dropping={dropping || undefined}
      onDragOver={handleDragOver}
      onDragLeave={(e) => {
        const next = e.relatedTarget;
        if (!(next instanceof Node && e.currentTarget.contains(next)))
          setDropping(false);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDropping(false);
        attach([...e.dataTransfer.files]);
      }}
    >
      {draft.problem && (
        <Notice
          tone="error"
          message={draft.problem}
          action={
            <IconButton
              variant="plain"
              className="dismiss"
              aria-label="Dismiss"
              onClick={() => {
                draft.dismissProblem();
                textareaRef.current?.focus();
              }}
            >
              <Icon name="close" size={14} />
            </IconButton>
          }
        />
      )}
      <DraftMaterialList
        attachments={draft.attachments}
        references={draft.references}
        adding={draft.adding}
        loadPreview={materials.preview}
        onRemoveAttachment={(id) => {
          draft.removeAttachment(id);
          textareaRef.current?.focus();
        }}
        onRemoveReference={(item) => {
          draft.removeReference(item);
          textareaRef.current?.focus();
        }}
      />
      <div className="chat-input-bar mention-anchor">
        {mentions && <MentionPopover list={mentions} onPick={mentionItem} />}
        <FilePickerButton
          variant="plain"
          className="attach-btn"
          aria-label="Attach files"
          title="Attach images or text files"
          onPick={attach}
        >
          <Icon name="attach" size={20} />
        </FilePickerButton>
        <Textarea
          ref={textareaRef}
          className="chat-textarea"
          value={draft.text}
          onChange={(e) => {
            draft.setText(e.target.value);
            setCaret(e.target.selectionStart);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onPaste={handlePaste}
          onKeyDown={handleKeyDown}
          aria-autocomplete="list"
          aria-controls={hasOptions ? mentions.id : undefined}
          aria-activedescendant={
            hasOptions ? mentions.optionId(mentions.activeIndex) : undefined
          }
          placeholder={placeholder}
          rows={1}
          aria-label="Message"
          aria-keyshortcuts="Meta+K Control+K"
        />
        {draft.isEmpty && !isBusy && activeSlot && (
          <CardDraft slot={activeSlot} prepare={prepare} />
        )}
        {isBusy ? (
          <IconButton
            variant="plain"
            type="button"
            className="send-btn stop"
            onClick={() => {
              textareaRef.current?.focus();
              onStop();
            }}
            aria-label="Stop generating"
            title="Stop generating"
          >
            <Icon name="stop" size={16} />
          </IconButton>
        ) : (
          <IconButton
            variant="plain"
            type="submit"
            className="send-btn"
            disabled={!draft.canSend}
            aria-label="Send message"
            title="Send message (Enter)"
          >
            <Icon name="send" size={20} />
          </IconButton>
        )}
      </div>
      <p className="input-hint">
        <span>
          <kbd>Enter</kbd> to send
        </span>
        <span>
          <kbd>Shift+Enter</kbd> for new line
        </span>
        <span>
          <kbd>@</kbd> to mention
        </span>
        <span>
          <kbd>{composerFocusShortcutLabel()}</kbd> to focus
        </span>
      </p>
    </form>
  );
});

const styles: Record<string, CSSProperties> = {
  form: {
    width: "100%",
    maxWidth: "var(--chat-shell-width)",
    alignSelf: "center",
    flexShrink: 0,
    display: "flex",
    flexDirection: "column",
    gap: "10px",
    padding: "10px 20px 10px",
    position: "relative",
    zIndex: 1,
  },
};
