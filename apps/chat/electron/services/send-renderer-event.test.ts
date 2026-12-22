import { noMaterials, textDraft } from "../test-support/messages.js";
import { IPC_CHANNELS } from "../../shared/ipc.js";
import { configuredAgent } from "../test-support/configured-agent.js";
import { expect, it } from "bun:test";
import { sendRendererEvent } from "./send-renderer-event.js";
import { ChatApplicationService } from "./chat-application-service.js";
import { createInMemoryStorageRepository } from "../test-support/in-memory-storage-repository.js";

it("finishes and persists a streamed response after its renderer closes", async () => {
  let destroyed = false;
  const delivered: unknown[][] = [];
  const contents = {
    isDestroyed: () => destroyed,
    send: (channel: string, ...args: unknown[]) => {
      if (destroyed) throw new Error("Object has been destroyed");
      delivered.push([channel, ...args]);
    },
  };
  const storage = createInMemoryStorageRepository();
  const chat = new ChatApplicationService(
    storage,
    noMaterials,
    configuredAgent({
      runUserTurn: async (_key, _history, stream) => {
        stream.onText("Hello");
        destroyed = true;
        stream.onText(" there");
        await stream.onMessage({ content: "Hello there" });
      },
      runEventTurn: async () => ({ disposition: "silent" }),
    }),
    (history) =>
      sendRendererEvent(contents, IPC_CHANNELS.onConversationChanged, history),
    () => {},
  );
  expect(
    await chat.sendMessage(textDraft("Hi"), {
      streamingText: (text, id) =>
        sendRendererEvent(contents, IPC_CHANNELS.onStreamingText, text, id),
      streamEnded: () => sendRendererEvent(contents, IPC_CHANNELS.onStreamEnd),
    }),
  ).toEqual({ success: true });
  expect(delivered).toEqual([
    [
      IPC_CHANNELS.onConversationChanged,
      [{ id: expect.any(String), role: "user", content: "Hi" }],
    ],
    [IPC_CHANNELS.onStreamingText, "Hello", expect.any(String)],
  ]);
  expect(await chat.getConversation()).toEqual([
    { id: expect.any(String), role: "user", content: "Hi" },
    { id: expect.any(String), role: "assistant", content: "Hello there" },
  ]);
});

it("preserves delivery errors unrelated to renderer destruction", () => {
  const contents = {
    isDestroyed: () => false,
    send: () => {
      throw new Error("Cannot serialize event");
    },
  };
  expect(() => sendRendererEvent(contents, IPC_CHANNELS.onStreamEnd)).toThrow(
    "Cannot serialize event",
  );
});
