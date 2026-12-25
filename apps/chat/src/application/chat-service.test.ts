import type { ChatMessage } from "../domain/chat";
import { isChatMessage } from "../../shared/conversation";
import { describe, expect, it } from "bun:test";
import type {
  ChatGateway,
  ChatSendResult,
  StreamingHandlers,
} from "./ports/chat-gateway";
import { ChatService } from "./chat-service";

const textDraft = (content: string) => ({
  content,
  attachmentIds: [],
  references: [],
});

function createGateway() {
  let streamingHandlers: StreamingHandlers | null = null;
  let sentMessage = "";
  let cancelCount = 0;

  const gateway: ChatGateway = {
    cancelMessage: async () => {
      cancelCount += 1;
    },
    fetchSettings: async () => ({ theme: "robot", variant: "einstein" }),
    persistSettings: async () => undefined,
    fetchConversation: async () => [
      { id: "assistant-hello", role: "assistant", content: "Hello" },
    ],
    clearConversation: async () => undefined,
    sendMessage: async (message) => {
      if (!("content" in message)) throw new Error("Unexpected retry");
      sentMessage = message.content;
      return { success: true };
    },
    answerQuestion: async () => ({ success: true }),
    subscribeToStreaming: (handlers) => {
      streamingHandlers = handlers;
      return () => {
        if (streamingHandlers === handlers) streamingHandlers = null;
      };
    },
    onFunctionCall: () => () => undefined,
  };

  return {
    gateway,
    getStreamingHandlers: () => streamingHandlers,
    getSentMessage: () => sentMessage,
    getCancelCount: () => cancelCount,
  };
}

describe("ChatService", () => {
  it.each<ChatSendResult>([
    { success: true },
    { success: false, error: "Old failure" },
  ])(
    "an older request result cannot finish or fail a newer turn: %j",
    async (oldResult) => {
      const testGateway = createGateway();
      const old = Promise.withResolvers<ChatSendResult>();
      const current = Promise.withResolvers<ChatSendResult>();
      let sends = 0;
      testGateway.gateway.sendMessage = () =>
        ++sends === 1 ? old.promise : current.promise;
      const service = new ChatService(testGateway.gateway, {
        theme: "default",
        variant: "human",
      });
      await service.start();
      const first = service.sendMessage(textDraft("First"));
      testGateway.getStreamingHandlers()?.onStreamEnd();
      const second = service.sendMessage(textDraft("Second"));
      testGateway
        .getStreamingHandlers()
        ?.onText("New answer", "assistant-new-answer");
      old.resolve(oldResult);
      await first;
      expect(service.getSnapshot()).toMatchObject({
        isLoading: true,
        isStreaming: true,
        error: null,
      });
      expect(service.getSnapshot().visibleItems.at(-1)).toMatchObject({
        content: "New answer",
      });
      current.resolve({ success: true });
      await second;
      expect(service.getSnapshot().isLoading).toBe(false);
    },
  );

  it("shows a message at once, and once only when it is saved", async () => {
    const testGateway = createGateway();
    const completion = Promise.withResolvers<ChatSendResult>();
    let request: Parameters<ChatGateway["sendMessage"]>[0] | undefined;
    testGateway.gateway.sendMessage = (message) => {
      request = message;
      return completion.promise;
    };
    const service = new ChatService(testGateway.gateway, {
      theme: "default",
      variant: "human",
    });
    await service.start();
    const references = [
      { title: "Groceries", label: "Notes", icon: "bookmark" as const },
    ];
    const shown = () => service.getSnapshot().visibleItems.slice(1);
    const send = service.sendMessage(textDraft("Hi"), { references });
    if (!request || !("content" in request)) throw new Error("Not sent");
    const sent = {
      id: request.id,
      role: "user" as const,
      content: "Hi",
      references,
    };
    expect(shown()).toEqual([sent]);
    // A background reply can finish first. The message stays below it.
    const hello: ChatMessage = { id: "hello", role: "assistant", content: "" };
    const update = { ...hello, id: "update", content: "Timer done" };
    testGateway.getStreamingHandlers()?.onConversationChanged([hello, update]);
    expect(shown()).toEqual([update, sent]);
    testGateway
      .getStreamingHandlers()
      ?.onConversationChanged([hello, update, sent]);
    expect(shown()).toEqual([update, sent]);
    completion.resolve({ success: true });
    await send;
    expect(shown()).toEqual([update, sent]);
  });

  it("takes a message off the screen when it was not sent", async () => {
    const testGateway = createGateway();
    testGateway.gateway.sendMessage = async () => ({
      success: false,
      error: "Stopped before the message was sent.",
    });
    const service = new ChatService(testGateway.gateway, {
      theme: "default",
      variant: "human",
    });
    await service.start();
    await service.sendMessage(textDraft("Hi"));
    expect(service.getSnapshot().visibleItems).toHaveLength(1);
  });

  it("late hydration preserves a saved theme while loading the untouched variant", async () => {
    const testGateway = createGateway();
    const settings =
      Promise.withResolvers<
        Awaited<ReturnType<ChatGateway["fetchSettings"]>>
      >();
    testGateway.gateway.fetchSettings = () => settings.promise;
    const service = new ChatService(testGateway.gateway, {
      theme: "default",
      variant: "human",
    });
    const started = service.start();
    expect(await service.changeTheme("alien")).toBe(true);
    settings.resolve({ theme: "robot", variant: "einstein" });
    await started;
    expect(service.getSnapshot().settings).toEqual({
      theme: "alien",
      variant: "einstein",
    });
  });

  it("late hydration preserves a saved variant while loading the untouched theme", async () => {
    const testGateway = createGateway();
    const settings =
      Promise.withResolvers<
        Awaited<ReturnType<ChatGateway["fetchSettings"]>>
      >();
    testGateway.gateway.fetchSettings = () => settings.promise;
    const service = new ChatService(testGateway.gateway, {
      theme: "default",
      variant: "einstein",
    });
    const started = service.start();
    expect(await service.changeVariant("human")).toBe(true);
    settings.resolve({ theme: "robot", variant: "einstein" });
    await started;
    expect(service.getSnapshot().settings).toEqual({
      theme: "robot",
      variant: "human",
    });
  });

  it("owns hydration and the main-process conversation projection outside React", async () => {
    const testGateway = createGateway();
    const service = new ChatService(testGateway.gateway, {
      theme: "default",
      variant: "human",
    });

    await service.start();
    expect(service.getSnapshot().settings).toEqual({
      theme: "robot",
      variant: "einstein",
    });

    await service.sendMessage(textDraft("Hi"));
    expect(testGateway.getSentMessage()).toBe("Hi");
    testGateway.getStreamingHandlers()?.onConversationChanged([
      { id: "assistant-hello", role: "assistant", content: "Hello" },
      { id: "user-hi", role: "user", content: "Hi" },
    ]);

    testGateway
      .getStreamingHandlers()
      ?.onText("Hello back", "assistant-hello-back");
    expect(service.getSnapshot().visibleItems.at(-1)).toMatchObject({
      content: "Hello back",
    });
    testGateway.getStreamingHandlers()?.onStreamEnd();
    testGateway.getStreamingHandlers()?.onConversationChanged([
      { id: "assistant-hello", role: "assistant", content: "Hello" },
      { id: "user-hi", role: "user", content: "Hi" },
      { id: "assistant-hello-back", role: "assistant", content: "Hello back" },
    ]);

    expect(service.getSnapshot().isLoading).toBe(false);
    expect(service.getSnapshot().visibleItems.at(-1)).toEqual({
      id: "assistant-hello-back",
      role: "assistant",
      content: "Hello back",
    });
  });

  it("hands off the streamed reply without a blank frame or duplicate", async () => {
    const testGateway = createGateway();
    const service = new ChatService(testGateway.gateway, {
      theme: "default",
      variant: "human",
    });
    await service.start();
    testGateway.getStreamingHandlers()?.onConversationChanged([]);

    await service.sendMessage(textDraft("Hi"));
    testGateway
      .getStreamingHandlers()
      ?.onConversationChanged([{ id: "user-hi", role: "user", content: "Hi" }]);
    testGateway
      .getStreamingHandlers()
      ?.onText("Hello back", "assistant-hello-back");

    // Stream end arrives before the persisted conversation: the streamed
    // text must stay visible instead of blanking for a frame.
    testGateway.getStreamingHandlers()?.onStreamEnd();
    expect(service.getSnapshot().visibleItems.at(-1)).toEqual({
      id: "assistant-hello-back",
      role: "assistant",
      content: "Hello back",
    });

    // Once persisted, the reply renders exactly once.
    testGateway.getStreamingHandlers()?.onConversationChanged([
      { id: "user-hi", role: "user", content: "Hi" },
      { id: "assistant-hello-back", role: "assistant", content: "Hello back" },
    ]);
    const assistantMessages = service
      .getSnapshot()
      .visibleItems.filter(
        (item) => isChatMessage(item) && item.role === "assistant",
      );
    expect(assistantMessages).toEqual([
      { id: "assistant-hello-back", role: "assistant", content: "Hello back" },
    ]);
  });

  it("hands off inline streamed citations to structured persisted sources without duplicating the response", async () => {
    const testGateway = createGateway();
    const service = new ChatService(testGateway.gateway, {
      theme: "default",
      variant: "human",
    });
    await service.start();
    const handlers = testGateway.getStreamingHandlers();
    handlers?.onConversationChanged([
      { id: "user-search", role: "user", content: "Search" },
    ]);
    handlers?.onText("News. [NASA](https://www.nasa.gov/)", "assistant-news");
    handlers?.onStreamEnd();
    const response = {
      id: "assistant-news",
      role: "assistant",
      content: "News.",
      sources: [{ title: "NASA", url: "https://www.nasa.gov/" }],
    } satisfies ChatMessage;
    handlers?.onConversationChanged([
      { id: "user-search", role: "user", content: "Search" },
      response,
    ]);
    expect(service.getSnapshot().visibleItems).toEqual([
      { id: "user-search", role: "user", content: "Search" },
      response,
    ]);
  });

  it("forwards stopStreaming to the gateway only while a turn is in flight", async () => {
    const testGateway = createGateway();
    const service = new ChatService(testGateway.gateway, {
      theme: "default",
      variant: "human",
    });
    await service.start();

    await service.stopStreaming();
    expect(testGateway.getCancelCount()).toBe(0);

    void service.sendMessage(textDraft("Hi"));
    expect(service.getSnapshot().isLoading).toBe(true);
    await service.stopStreaming();
    expect(testGateway.getCancelCount()).toBe(1);
  });
});

it("can stop a reply that was running before the window reloaded", async () => {
  const testGateway = createGateway();
  const service = new ChatService(testGateway.gateway, {
    theme: "default",
    variant: "human",
  });
  await service.start();
  testGateway.getStreamingHandlers()?.onText("and the dragon", "running");
  expect(service.getSnapshot().isLoading).toBe(true);
  await service.stopStreaming();
  expect(testGateway.getCancelCount()).toBe(1);
  testGateway.getStreamingHandlers()?.onStreamEnd();
  expect(service.getSnapshot()).toMatchObject({
    isLoading: false,
    isStreaming: false,
  });
});

it("keeps loading during work after a completed acknowledgment and renders the answer separately", async () => {
  const testGateway = createGateway();
  const done = Promise.withResolvers<ChatSendResult>();
  const user: ChatMessage = { id: "", role: "user", content: "Check" };
  testGateway.gateway.sendMessage = (message) => {
    if ("content" in message) user.id = message.id;
    return done.promise;
  };
  const service = new ChatService(testGateway.gateway, {
    theme: "default",
    variant: "human",
  });
  await service.start();
  const sending = service.sendMessage(textDraft("Check"));
  const handlers = testGateway.getStreamingHandlers();
  const ack = {
    id: "assistant-i-ll-check",
    role: "assistant",
    content: "I'll check.",
    phase: "commentary",
  } satisfies ChatMessage;
  handlers?.onConversationChanged([user]);
  handlers?.onText(ack.content, ack.id);
  handlers?.onConversationChanged([user, ack]);
  expect(service.getSnapshot()).toMatchObject({
    isLoading: true,
    isStreaming: false,
    visibleItems: [user, ack],
  });
  handlers?.onText("Done.", "assistant-done");
  expect(service.getSnapshot().isStreaming).toBe(true);
  const final = {
    id: "assistant-done",
    role: "assistant",
    content: "Done.",
    phase: "final_answer",
  } satisfies ChatMessage;
  handlers?.onConversationChanged([user, ack, final]);
  handlers?.onStreamEnd();
  done.resolve({ success: true });
  await sending;
  expect(service.getSnapshot()).toMatchObject({
    isLoading: false,
    isStreaming: false,
    visibleItems: [user, ack, final],
  });
});

it("uses message identity to preserve repeated replies and hand off normalized text", async () => {
  const { gateway, getStreamingHandlers } = createGateway();
  const service = new ChatService(gateway, {
    theme: "default",
    variant: "human",
  });
  await service.start();
  const handlers = getStreamingHandlers();
  const earlier: ChatMessage = {
    id: "earlier",
    role: "assistant",
    content: "Same reply",
  };
  const final: ChatMessage = {
    id: "new-reply",
    role: "assistant",
    content: "Same reply",
  };
  handlers?.onConversationChanged([earlier]);
  handlers?.onText("  Same reply  ", final.id);
  handlers?.onStreamEnd();
  expect(
    service.getSnapshot().visibleItems.map((message) => message.id),
  ).toEqual([earlier.id, final.id]);
  handlers?.onConversationChanged([earlier, final]);
  expect(service.getSnapshot().visibleItems).toEqual([earlier, final]);
});

it("does not restore cleared messages from a slow initial snapshot", async () => {
  const { gateway } = createGateway();
  const history = Promise.withResolvers<ChatMessage[]>();
  gateway.fetchConversation = () => history.promise;
  const service = new ChatService(gateway, {
    theme: "default",
    variant: "human",
  });
  const starting = service.start();
  expect(await service.clearConversation()).toBe(true);
  history.resolve([{ id: "stale", role: "user", content: "Already cleared" }]);
  await starting;
  expect(service.getSnapshot().visibleItems).toEqual([]);
});

it("clears a failure for good, and still reports it if it happens again", async () => {
  const { gateway } = createGateway();
  const failure = "OpenAI is having trouble right now.";
  gateway.sendMessage = async () => ({
    success: false,
    saved: true,
    error: failure,
  });
  const service = new ChatService(gateway, {
    theme: "default",
    variant: "human",
  });
  await service.start();
  await service.sendMessage(textDraft("Hello"));
  expect(service.getSnapshot().error).toBe(failure);

  service.clearError();
  expect(service.getSnapshot().error).toBeNull();

  await service.sendMessage(textDraft("Hello again"));
  expect(service.getSnapshot().error).toBe(failure);
});

it("says when the conversation is in place, so that only new replies are announced", async () => {
  const settings = { theme: "default", variant: "human" } as const;
  const loaded = new ChatService(createGateway().gateway, settings);
  expect(loaded.getSnapshot().isReady).toBe(false);
  await loaded.start();
  expect(loaded.getSnapshot().isReady).toBe(true);

  const { gateway, getStreamingHandlers: handlers } = createGateway();
  const failed = new ChatService(
    {
      ...gateway,
      fetchConversation: () => Promise.reject(new Error("Unreadable")),
    },
    settings,
  );
  await failed.start();
  expect(failed.getSnapshot()).toMatchObject({
    isReady: false,
    error: "Unreadable",
  });
  // Saving the next message brings the earlier ones. None of them is new.
  handlers()?.onConversationChanged([
    { id: "old", role: "assistant", content: "Earlier" },
  ]);
  expect(failed.getSnapshot().isReady).toBe(true);
});

it("drops an early streamed bubble once initial hydration loads the persisted reply, and unsubscribes on stop", async () => {
  const { gateway, getStreamingHandlers } = createGateway();
  const history = Promise.withResolvers<ChatMessage[]>();
  gateway.fetchConversation = () => history.promise;
  const service = new ChatService(gateway, {
    theme: "default",
    variant: "human",
  });
  const starting = service.start();
  getStreamingHandlers()?.onText("Already saved", "assistant-early");
  history.resolve([
    { id: "assistant-early", role: "assistant", content: "Already saved" },
  ]);
  await starting;
  expect(service.getSnapshot().visibleItems).toEqual([
    { id: "assistant-early", role: "assistant", content: "Already saved" },
  ]);

  service.stop();
  expect(getStreamingHandlers()).toBeNull();
});
