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
        streamingHandlers = null;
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
  it("recovers a completed response after a subscription gap without sending it again", async () => {
    const testGateway = createGateway();
    const completion = Promise.withResolvers<ChatSendResult>();
    let persisted = false;
    let sends = 0;
    testGateway.gateway.sendMessage = () => {
      sends++;
      return completion.promise;
    };
    testGateway.gateway.fetchConversation = async () =>
      persisted
        ? [
            { id: "user-hi", role: "user", content: "Hi" },
            {
              id: "assistant-complete-answer",
              role: "assistant",
              content: "Complete answer",
            },
          ]
        : [{ id: "user-hi", role: "user", content: "Hi" }];
    const service = new ChatService(testGateway.gateway, {
      theme: "default",
      variant: "human",
    });
    await service.start();
    const send = service.sendMessage(textDraft("Hi"));
    const retiredHandlers = testGateway.getStreamingHandlers();
    retiredHandlers?.onText("Complete", "assistant-complete-answer");
    service.stop();
    await service.start();
    retiredHandlers?.onText(" stale", "assistant-complete-answer");
    retiredHandlers?.onStreamEnd();
    expect(service.getSnapshot().isLoading).toBe(true);
    persisted = true;
    completion.resolve({ success: true });
    await send;
    expect(sends).toBe(1);
    expect(service.getSnapshot()).toMatchObject({
      isLoading: false,
      isStreaming: false,
      error: null,
      visibleItems: [
        { id: "user-hi", role: "user", content: "Hi" },
        {
          id: "assistant-complete-answer",
          role: "assistant",
          content: "Complete answer",
        },
      ],
    });
    service.stop();
  });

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
      expect(service.getSnapshot().visibleItems.at(-1)).toMatchObject({ content: "New answer" });
      current.resolve({ success: true });
      await second;
      expect(service.getSnapshot().isLoading).toBe(false);
      service.stop();
    },
  );

  it("conversation recovery does not overwrite a newer live projection", async () => {
    const testGateway = createGateway();
    const completion = Promise.withResolvers<ChatSendResult>();
    const recovery =
      Promise.withResolvers<
        Awaited<ReturnType<ChatGateway["fetchConversation"]>>
      >();
    const recoveryStarted = Promise.withResolvers<void>();
    let reads = 0;
    testGateway.gateway.sendMessage = () => completion.promise;
    testGateway.gateway.fetchConversation = () => {
      if (++reads < 3) return Promise.resolve([]);
      recoveryStarted.resolve();
      return recovery.promise;
    };
    const service = new ChatService(testGateway.gateway, {
      theme: "default",
      variant: "human",
    });
    await service.start();
    const send = service.sendMessage(textDraft("Hi"));
    service.stop();
    await service.start();
    completion.resolve({ success: true });
    await recoveryStarted.promise;
    testGateway.getStreamingHandlers()?.onConversationChanged([
      {
        id: "assistant-newer-event-reply",
        role: "assistant",
        content: "Newer event reply",
      },
    ]);
    recovery.resolve([
      {
        id: "assistant-older-recovered-reply",
        role: "assistant",
        content: "Older recovered reply",
      },
    ]);
    await send;
    expect(service.getSnapshot().visibleItems).toEqual([
      {
        id: "assistant-newer-event-reply",
        role: "assistant",
        content: "Newer event reply",
      },
    ]);
    service.stop();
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
    service.stop();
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
    service.stop();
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
    expect(service.getSnapshot().visibleItems.at(-1)).toMatchObject({ content: "Hello back" });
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
    service.stop();
    expect(testGateway.getStreamingHandlers()).toBeNull();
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

    service.stop();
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
    service.stop();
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

    service.stop();
  });
});

it("ignores hydration from a stopped React subscription after restart", async () => {
  const testGateway = createGateway();
  const oldSettings =
    Promise.withResolvers<Awaited<ReturnType<ChatGateway["fetchSettings"]>>>();
  let fetchCount = 0;
  testGateway.gateway.fetchSettings = () =>
    ++fetchCount === 1
      ? oldSettings.promise
      : Promise.resolve({ theme: "default", variant: "human" });
  const service = new ChatService(testGateway.gateway, {
    theme: "default",
    variant: "human",
  });
  const firstStart = service.start();
  service.stop();
  await service.start();
  oldSettings.resolve({ theme: "robot", variant: "einstein" });
  await firstStart;
  expect(service.getSnapshot().settings).toEqual({
    theme: "default",
    variant: "human",
  });
  service.stop();
});

it("ignores errors from hydration that completed after unmount", async () => {
  const testGateway = createGateway();
  const settings =
    Promise.withResolvers<Awaited<ReturnType<ChatGateway["fetchSettings"]>>>();
  testGateway.gateway.fetchSettings = () => settings.promise;
  const service = new ChatService(testGateway.gateway, {
    theme: "default",
    variant: "human",
  });
  const started = service.start();
  service.stop();
  settings.reject(new Error("Late failure"));
  await started;
  expect(service.getSnapshot().error).toBeNull();
});

it("keeps loading during work after a completed acknowledgment and renders the answer separately", async () => {
  const testGateway = createGateway();
  const done = Promise.withResolvers<ChatSendResult>();
  testGateway.gateway.sendMessage = () => done.promise;
  const service = new ChatService(testGateway.gateway, {
    theme: "default",
    variant: "human",
  });
  await service.start();
  const sending = service.sendMessage(textDraft("Check"));
  const handlers = testGateway.getStreamingHandlers();
  const user = {
    id: "user-check",
    role: "user",
    content: "Check",
  } satisfies ChatMessage;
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
  service.stop();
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
  service.stop();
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
  service.stop();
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
  service.stop();
  await service.start();
  expect(service.getSnapshot().error).toBeNull();

  await service.sendMessage(textDraft("Hello again"));
  expect(service.getSnapshot().error).toBe(failure);
  service.stop();
});
