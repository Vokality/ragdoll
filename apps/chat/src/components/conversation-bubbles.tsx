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
import { isChatMessage, type ConversationItem } from "../../shared/conversation";
import type { ChatMessage } from "../domain/chat";
import type { ConversationPanelService } from "../application/conversation-panel-service";
import { MessageMaterials, type LoadPreview } from "./message-materials";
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

export function ConversationBubbles({
  items,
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
  const [away, setAway] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollbarVisible, setScrollbarVisible] = useState(false);
  const hideScrollbarRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollInputUntilRef = useRef(0);
  const markScrollInput = () => {
    scrollInputUntilRef.current = Date.now() + 1500;
  };
  const automaticScrollRef = useRef<number | null>(null);
  const followBottom = useCallback((container: HTMLDivElement) => {
    if (!pinnedRef.current) {
      pinnedRef.current = true;
      setAway(false);
    }
    const bottom = Math.max(0, container.scrollHeight - container.clientHeight);
    if (container.scrollTop === bottom) return;
    automaticScrollRef.current = bottom;
    container.scrollTop = bottom;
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
  const lastContent = lastMessage?.content ?? "";

  const { smoothedContent, isRevealing } = useAssistantReveal(
    lastMessage,
    isStreaming,
  );

  // Follow new content only while the user hasn't scrolled up to read;
  // their own new message always snaps the view back down.
  useLayoutEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    if (pinnedRef.current || lastMessage?.role === "user") {
      followBottom(container);
    }
  }, [
    followBottom,
    items.length,
    lastContent,
    smoothedContent,
    isStreaming,
    lastMessage?.role,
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
        followBottom(container);
    });
    observer.observe(container);
    if (container.firstElementChild)
      observer.observe(container.firstElementChild);
    return () => observer.disconnect();
  }, [hasConversation, followBottom]);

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
    pinnedRef.current = scrollHeight - scrollTop - clientHeight < PIN_THRESHOLD;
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

  if (!hasConversation) return null;

  return (
    <>
      <div
        tabIndex={0}
        role="log"
        aria-label="Conversation"
        ref={scrollRef}
        className={`conversation-scroller${scrollbarVisible ? " is-scrolling" : ""}`}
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
        aria-live="polite"
      >
        <div style={styles.list}>
          {items.map((item) => {
            if (!isChatMessage(item)) {
              if (item.kind === "input")
                return (
                  <ConversationQuestion
                    key={item.id}
                    question={item}
                    onAnswer={onAnswer}
                    onAnswered={onAnswered}
                  />
                );
              return item.type === "extension" ? (
                <ConversationPanel key={item.id} view={item} panels={panels} />
              ) : (
                <ConversationAppView
                  key={item.id}
                  view={item}
                  apps={apps}
                  onDraft={onDraft}
                />
              );
            }
            const message = item;
            const reveal =
              message === lastMessage &&
              message.role === "assistant" &&
              (isStreaming || isRevealing);
            return (
              <Bubble
                key={message.id}
                role={message.role}
                content={reveal ? smoothedContent : message.content}
                incomplete={message.incomplete}
                sources={message.sources}
                attachments={message.attachments}
                references={message.references}
                loadPreview={loadPreview}
                typing={reveal && !smoothedContent.trim()}
              />
            );
          })}
          {recovery && (
            <div className="reply-recovery">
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
      {away && (
        <IconButton
          aria-label="Jump to latest"
          title="Jump to latest"
          className="jump-latest"
          onClick={() => {
            const container = scrollRef.current;
            if (!container) return;
            followBottom(container);
            container.focus({ preventScroll: true });
          }}
        >
          <Icon name="latest" />
        </IconButton>
      )}
    </>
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
  | "role"
  | "content"
  | "sources"
  | "incomplete"
  | "attachments"
  | "references"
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

/** Reveal state belongs to a message ID, including when the visible history window shifts. */
function useAssistantReveal(
  message: ChatMessage | undefined,
  streaming: boolean,
) {
  const assistant = message?.role === "assistant" ? message : null;
  const content = assistant?.content ?? "";
  const smoothedContent = useSmoothText(
    content,
    assistant?.id ?? "",
    streaming && assistant !== null,
  );
  return {
    smoothedContent,
    isRevealing: assistant !== null && smoothedContent.length < content.length,
  };
}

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
