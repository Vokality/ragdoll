import React, { act, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import type {
  ChatMessageDto,
  ChatSendResult,
  ConversationItem,
} from "../shared/conversation.ts";
import { ChatService } from "../src/application/chat-service.ts";
import { ConversationBubbles } from "../src/components/conversation-bubbles.tsx";
import { createElectronChatGateway } from "../src/infrastructure/electron-chat-gateway.ts";
import "../src/styles/global.css";
import {
  createFakeConversationBubblesProps,
  createFakeElectronAPI,
  mustElement,
  mustQuery,
} from "./fixture-fakes.ts";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

let emitText: ((text: string, messageId: string) => void) | undefined;
let emitStreamEnd: (() => void) | undefined;
let emitConversationChanged:
  ((conversation: ConversationItem[]) => void) | undefined;

let resolveDone: ((result: ChatSendResult) => void) | undefined;
const donePromise = new Promise<ChatSendResult>((resolve) => {
  resolveDone = resolve;
});

const user: ChatMessageDto = { id: "user", role: "user", content: "Search" };
const ack: ChatMessageDto = {
  id: "ack",
  role: "assistant",
  content: "I'll look that up.",
  phase: "commentary",
};
const answer: ChatMessageDto = {
  id: "answer",
  role: "assistant",
  content: "Here is the answer.",
  phase: "final_answer",
  sources: [{ title: "Source", url: "https://example.com/" }],
};

const api = createFakeElectronAPI({
  getSettings: async () => ({ theme: "default", variant: "human" }),
  getConversation: async () => [],
  onStreamingText: (callback) => {
    emitText = callback;
    return () => {};
  },
  onStreamEnd: (callback) => {
    emitStreamEnd = callback;
    return () => {};
  },
  onConversationChanged: (callback) => {
    emitConversationChanged = callback;
    return () => {};
  },
  sendMessage: (request) => {
    if ("id" in request) user.id = request.id;
    return donePromise;
  },
});

const service = new ChatService(createElectronChatGateway(api), {
  theme: "default",
  variant: "human",
});
const bubbleProps = createFakeConversationBubblesProps();

function Sample() {
  const state = useSyncExternalStore(service.subscribe, service.getSnapshot);
  return React.createElement(
    "div",
    {
      style: { display: "flex", flexDirection: "column", width: "100%" },
    },
    React.createElement(
      "div",
      { role: "status" },
      state.isLoading ? "Thinking" : "Idle",
    ),
    React.createElement(ConversationBubbles, {
      ...bubbleProps,
      items: state.visibleItems,
      isReady: state.isReady,
      isStreaming: state.isStreaming,
    }),
  );
}

const root = createRoot(mustElement("root"));

const check = (ok: unknown, message: string): void => {
  if (!ok) throw new Error(message);
};

try {
  await service.start();
  if (!emitText || !emitStreamEnd || !emitConversationChanged) {
    throw new Error("Streaming handlers did not subscribe");
  }
  const handlers = {
    onText: emitText,
    onStreamEnd: emitStreamEnd,
    onConversationChanged: emitConversationChanged,
  };
  await act(async () => root.render(React.createElement(Sample)));
  let turn: Promise<ChatSendResult> | undefined;
  await act(async () => {
    turn = service.sendMessage({
      content: "Search",
      attachmentIds: [],
      references: [],
    });
  });
  const outgoing = document.querySelector<HTMLElement>(".bubble-user");
  check(
    outgoing?.nextElementSibling?.querySelector(".typing-dots"),
    "The message and the typing indicator did not appear at once",
  );
  await act(async () => handlers.onConversationChanged([{ ...user }]));
  check(
    document.querySelector(".bubble-user") === outgoing &&
      document.querySelectorAll(".bubble-user").length === 1,
    "Saving the message drew it again",
  );
  const waiting = document.querySelector<HTMLElement>(".bubble-assistant");
  if (!waiting?.querySelector(".typing-dots")) {
    throw new Error("Missing typing indicator");
  }
  const lineHeight = waiting.offsetHeight;
  await act(async () => {
    handlers.onText(ack.content, ack.id);
    handlers.onConversationChanged([user, ack]);
  });
  check(
    mustQuery('[role="status"]').textContent === "Thinking",
    "Progress ended the busy state",
  );
  check(
    document.querySelectorAll(".bubble-assistant").length === 1,
    "Acknowledgment duplicated",
  );
  check(
    (mustQuery(".bubble-assistant").textContent ?? "").includes(ack.content),
    "Acknowledgment missing while work is pending",
  );
  await act(async () => {
    handlers.onText(answer.content, answer.id);
  });
  const streamingBubble =
    document.querySelectorAll<HTMLElement>(".bubble-assistant")[1];
  if (
    !streamingBubble ||
    streamingBubble.offsetHeight < lineHeight ||
    getComputedStyle(streamingBubble).opacity !== "1"
  ) {
    throw new Error("Incoming text blanked or collapsed the reply");
  }
  check(
    streamingBubble.querySelector(".typing-dots") ||
      streamingBubble.textContent,
    "Reply lost its typing indicator before text appeared",
  );
  await act(async () => {
    handlers.onConversationChanged([user, ack, answer]);
    handlers.onStreamEnd();
    if (!resolveDone) throw new Error("Missing sendMessage resolver");
    resolveDone({ success: true });
    await turn;
  });
  check(
    mustQuery('[role="status"]').textContent === "Idle",
    "Final turn never ended",
  );
  const bubbles = document.querySelectorAll<HTMLElement>(".bubble-assistant");
  const firstBubble = bubbles[0];
  const secondBubble = bubbles[1];
  check(
    secondBubble === streamingBubble,
    "Persisting the stream remounted its bubble",
  );
  if (bubbles.length !== 2 || !firstBubble || !secondBubble) {
    throw new Error("Final answer merged with acknowledgment");
  }
  check(
    firstBubble.textContent === ack.content,
    "Acknowledgment changed during final answer",
  );
  check(
    !firstBubble.querySelector(".source-pill") &&
      secondBubble.querySelector(".source-pill"),
    "Sources attached to wrong message",
  );
  await act(async () => root.unmount());
  mustElement("result").textContent =
    "PASS: separate progress and final messages, busy lifecycle, and source ownership";
} catch (error) {
  mustElement("result").textContent =
    `FAIL: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`;
}
