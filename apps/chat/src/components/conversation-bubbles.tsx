import { Button, IconButton } from "./ui/button";
import { Icon } from "./ui/icons";
import { MessageMarkdown } from "./message-markdown";
import { ConversationPanel } from "./conversation-panel";
import { ConversationAppView } from "./conversation-app";
import type { ConversationAppClient } from "../application/conversation-app-client";
import {
  ConversationQuestion,
  type AnswerQuestion,
} from "./conversation-question";
import { RenderBoundary } from "@vokality/ragdoll-extensions/ui";
import {
  isChatMessage,
  type ConversationItem,
} from "../../shared/conversation";
import type { ChatMessage } from "../domain/chat";
import type { ConversationPanelService } from "../application/conversation-panel-service";
import { MessageMaterials, type LoadPreview } from "./message-materials";
import { ReplyAnnouncer } from "./reply-announcer";
import { SourcePills } from "./source-pills";
import {
  memo,
  useCallback,
  useLayoutEffect,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type UIEvent,
} from "react";
import { useSmoothText } from "../hooks/use-smooth-text";

export interface ConversationBubblesProps {
  recovery?: ChatMessage["recovery"];
  onRetry?: () => void;
  items: ConversationItem[];
  /** The saved conversation has loaded. */
  isReady: boolean;
  isStreaming: boolean;
  panels: ConversationPanelService;
  apps: ConversationAppClient;
  /** Offers a message for the user to send. False when they are writing one. */
  onDraft: (text: string) => boolean;
  loadPreview: LoadPreview;
  onAnswer: AnswerQuestion;
  onAnswered: () => void;
}

/** How close to the bottom (px) still counts as "following the stream". */
const PIN_THRESHOLD = 80;
/** Keeps a question clear of the fade at the top of the chat (px). */
const QUESTION_MARGIN = 20;

/** Where the chat scrolls to for the first line of an open question. */
function openQuestionTop(container: HTMLElement): number {
  const question = [...container.querySelectorAll("[data-open-question]")].at(
    -1,
  );
  if (!question) return Number.POSITIVE_INFINITY;
  const offset =
    question.getBoundingClientRect().top -
    container.getBoundingClientRect().top;
  return Math.max(0, container.scrollTop + offset - QUESTION_MARGIN);
}

export function ConversationBubbles({
  items,
  isReady,
  isStreaming,
  recovery,
  onRetry,
  panels,
  apps,
  onDraft,
  loadPreview,
  onAnswer,
  onAnswered,
}: ConversationBubblesProps) {
  // Whether the user is at (or near) the bottom. Starts pinned.
  const pinnedRef = useRef(true);
  const [pinned, setPinned] = useState(true);
  const [away, setAway] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollbarVisible, setScrollbarVisible] = useState(false);
  const hideScrollbarRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollInputUntilRef = useRef(0);
  // A new question is read from its first line, even when its buttons are below
  // the view. Once the reader moves, the chat follows its end like any other.
  const unreadQuestionRef = useRef<string | null>(null);
  const markScrollInput = () => {
    scrollInputUntilRef.current = Date.now() + 1500;
  };
  const automaticScrollRef = useRef<number | null>(null);
  const follow = useCallback((container: HTMLDivElement) => {
    const bottom = Math.max(0, container.scrollHeight - container.clientHeight);
    const target = Math.min(
      bottom,
      unreadQuestionRef.current ? openQuestionTop(container) : bottom,
    );
    pinnedRef.current = true;
    setPinned(true);
    setAway(bottom - target >= PIN_THRESHOLD);
    if (Math.abs(container.scrollTop - target) < 1) return;
    automaticScrollRef.current = target;
    container.scrollTop = target;
  }, []);
  useEffect(
    () => () => {
      if (hideScrollbarRef.current !== null)
        clearTimeout(hideScrollbarRef.current);
    },
    [],
  );
  const viewportRef = useRef({ width: 0, height: 0 });

  const lastItem = items.at(-1);
  const lastMessage =
    lastItem && isChatMessage(lastItem) ? lastItem : undefined;
  const openQuestion =
    lastItem &&
    !isChatMessage(lastItem) &&
    lastItem.kind === "input" &&
    !lastItem.response
      ? lastItem.id
      : null;

  useLayoutEffect(() => {
    unreadQuestionRef.current = openQuestion;
  }, [openQuestion]);

  // Follow new items only while the user hasn't scrolled up to read; their own
  // new message always snaps the view back down. The observer below follows a
  // reply as it grows.
  useLayoutEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    if (pinnedRef.current || lastMessage?.role === "user") follow(container);
  }, [
    follow,
    items.length,
    lastItem?.id,
    isStreaming,
    lastMessage?.role,
    openQuestion,
    recovery,
  ]);

  const hasConversation = items.length > 0;

  // Resizing the window or opening a card changes the viewport without a new
  // message. Keep the latest reply visible only while the reader is following it.
  useLayoutEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    const observer = new ResizeObserver(() => {
      viewportRef.current = {
        width: container.clientWidth,
        height: container.clientHeight,
      };
      if (pinnedRef.current || container.scrollHeight <= container.clientHeight)
        follow(container);
    });
    observer.observe(container);
    if (container.firstElementChild)
      observer.observe(container.firstElementChild);
    return () => observer.disconnect();
  }, [hasConversation, follow]);

  const handleScroll = (event: UIEvent<HTMLDivElement>) => {
    const { scrollTop, scrollHeight, clientHeight, clientWidth } =
      event.currentTarget;
    // A layout-driven scroll can precede ResizeObserver. It is not the reader
    // asking to leave the bottom of the conversation.
    if (
      viewportRef.current.width !== clientWidth ||
      viewportRef.current.height !== clientHeight
    )
      return;
    const automatic =
      automaticScrollRef.current !== null &&
      Math.abs(scrollTop - automaticScrollRef.current) < 1;
    automaticScrollRef.current = null;
    // The conversation can grow between following it and this event, for example
    // when a note finishes loading. That gap is not the reader scrolling away.
    if (automatic) return;
    unreadQuestionRef.current = null;
    pinnedRef.current = scrollHeight - scrollTop - clientHeight < PIN_THRESHOLD;
    setPinned(pinnedRef.current);
    setAway(!pinnedRef.current);
    if (Date.now() > scrollInputUntilRef.current) return;
    markScrollInput();
    setScrollbarVisible(true);
    if (hideScrollbarRef.current !== null)
      clearTimeout(hideScrollbarRef.current);
    hideScrollbarRef.current = setTimeout(
      () => setScrollbarVisible(false),
      1000,
    );
  };

  const awaitingReply = isStreaming && lastMessage?.role !== "assistant";

  return (
    <>
      {hasConversation && (
        <div
          tabIndex={0}
          role="log"
          aria-label="Conversation"
          ref={scrollRef}
          className={`conversation-scroller${pinned ? " is-following" : ""}${scrollbarVisible ? " is-scrolling" : ""}`}
          onScroll={handleScroll}
          onWheel={markScrollInput}
          onTouchMove={markScrollInput}
          onPointerDown={markScrollInput}
          onPointerMove={(event) => {
            if (event.buttons === 1) markScrollInput();
          }}
          onKeyDown={(event) => {
            if (
              [
                "ArrowUp",
                "ArrowDown",
                "PageUp",
                "PageDown",
                "Home",
                "End",
                " ",
              ].includes(event.key)
            )
              markScrollInput();
          }}
          style={styles.scroller}
          // ReplyAnnouncer reads each reply once it is complete.
          aria-live="off"
        >
          <div style={styles.list}>
            {items.map((item) => (
              <RenderBoundary
                key={item.id}
                resetOn={item}
                fallback={
                  <p className="conversation-note">
                    This part of the conversation couldn’t be shown.
                  </p>
                }
              >
                <ConversationEntry
                  item={item}
                  live={isStreaming && item === lastMessage}
                  panels={panels}
                  apps={apps}
                  onDraft={onDraft}
                  loadPreview={loadPreview}
                  onAnswer={onAnswer}
                  onAnswered={onAnswered}
                />
              </RenderBoundary>
            ))}
            {recovery && (
              <div className="reply-recovery" role="alert">
                <span>
                  {recovery.kind === "retry"
                    ? "Reply interrupted. Your message is saved."
                    : "Reply interrupted. Check what changed before repeating the action."}
                </span>
                {recovery.kind === "retry" && onRetry && (
                  <Button
                    variant="plain"
                    className="chip"
                    type="button"
                    onClick={onRetry}
                  >
                    Retry reply
                  </Button>
                )}
              </div>
            )}
            {awaitingReply && (
              <Bubble
                role="assistant"
                content=""
                loadPreview={loadPreview}
                typing
              />
            )}
          </div>
        </div>
      )}
      {isReady && <ReplyAnnouncer items={items} isStreaming={isStreaming} />}
      {hasConversation && away && (
        <IconButton
          aria-label="Jump to latest"
          title="Jump to latest"
          className="jump-latest"
          onClick={() => {
            const container = scrollRef.current;
            if (!container) return;
            unreadQuestionRef.current = null;
            follow(container);
            container.focus({ preventScroll: true });
          }}
        >
          <Icon name="latest" />
        </IconButton>
      )}
    </>
  );
}

interface ConversationEntryProps extends Pick<
  ConversationBubblesProps,
  "panels" | "apps" | "onDraft" | "loadPreview" | "onAnswer" | "onAnswered"
> {
  item: ConversationItem;
  /** The reply is still arriving in this item. */
  live: boolean;
}

/** Only an entry that changed renders again while a reply arrives. */
const ConversationEntry = memo(function ConversationEntry({
  item,
  live,
  panels,
  apps,
  onDraft,
  loadPreview,
  onAnswer,
  onAnswered,
}: ConversationEntryProps) {
  if (isChatMessage(item))
    return <Message message={item} live={live} loadPreview={loadPreview} />;
  if (item.kind === "input")
    return (
      <ConversationQuestion
        question={item}
        onAnswer={onAnswer}
        onAnswered={onAnswered}
      />
    );
  return item.type === "extension" ? (
    <ConversationPanel view={item} panels={panels} />
  ) : (
    <ConversationAppView view={item} apps={apps} onDraft={onDraft} />
  );
});

function Message({
  message,
  live,
  loadPreview,
}: {
  message: ChatMessage;
  live: boolean;
  loadPreview: LoadPreview;
}) {
  const shown = useSmoothText(
    message.content,
    live && message.role === "assistant",
  );
  const arriving = live || shown.length < message.content.length;
  return (
    <Bubble
      role={message.role}
      content={shown}
      incomplete={message.incomplete}
      sources={message.sources}
      attachments={message.attachments}
      references={message.references}
      loadPreview={loadPreview}
      typing={message.role === "assistant" && arriving && !shown.trim().length}
    />
  );
}

const Bubble = memo(function Bubble({
  role,
  content,
  sources,
  incomplete,
  attachments,
  references,
  loadPreview,
  typing,
}: Pick<
  ChatMessage,
  "role" | "content" | "sources" | "incomplete" | "attachments" | "references"
> & {
  loadPreview: LoadPreview;
  typing: boolean;
}) {
  return (
    <div
      className={`bubble bubble-${role}`}
      aria-label={typing ? "Lumen is typing" : undefined}
    >
      {typing ? (
        <span className="typing-dots">
          <span />
          <span />
          <span />
        </span>
      ) : (
        <>
          <MessageMaterials
            attachments={attachments}
            references={references}
            loadPreview={loadPreview}
          />
          {content && <MessageMarkdown content={content} />}
        </>
      )}
      {incomplete && <small className="incomplete-reply">Partial reply</small>}
      {role === "assistant" && sources?.length ? (
        <SourcePills sources={sources} />
      ) : null}
    </div>
  );
});

const styles: Record<string, CSSProperties> = {
  scroller: {
    flex: 1,
    // The scrollbar sits in this gutter, beside the messages.
    width: "calc(100% + 24px)",
    maxWidth: "calc(var(--chat-content-width) + 24px)",
    overflowY: "auto",
    margin: "8px -12px 0",
    padding: "18px 12px",
  },
  list: {
    display: "flex",
    flexDirection: "column",
    gap: "10px",
    width: "100%",
  },
};
