import { describe, expect, it } from "bun:test";
import type { ElectronAPI } from "../../shared/ipc";
import { createElectronChatGateway } from "./electron-chat-gateway";

describe("createElectronChatGateway", () => {
  it("converts unsuccessful operation results into thrown errors and wires composite stream unsubscribers", async () => {
    const unsubscribed: string[] = [];
    const api = {
      getSettings: async () => ({
        theme: "default" as const,
        variant: "human" as const,
      }),
      setSettings: async () => ({
        success: false as const,
        error: "Disk full",
      }),
      getConversation: async () => [],
      clearConversation: async () => ({
        success: false as const,
        error: "Clear failed",
      }),
      sendMessage: async () => ({ success: true as const }),
      answerQuestion: async () => ({ success: true as const }),
      cancelMessage: async () => ({
        success: false as const,
        error: "Cancel failed",
      }),
      onStreamingText: () => () => {
        unsubscribed.push("text");
      },
      onStreamEnd: () => () => {
        unsubscribed.push("end");
      },
      onConversationChanged: () => () => {
        unsubscribed.push("conversation");
      },
      onFunctionCall: () => () => {
        unsubscribed.push("function");
      },
    } as unknown as ElectronAPI;

    const gateway = createElectronChatGateway(api);

    await expect(gateway.persistSettings({ theme: "robot" })).rejects.toThrow(
      "Disk full",
    );
    await expect(gateway.clearConversation()).rejects.toThrow("Clear failed");
    await expect(gateway.cancelMessage()).rejects.toThrow("Cancel failed");

    const stopStreaming = gateway.subscribeToStreaming({
      onText: () => {},
      onStreamEnd: () => {},
      onConversationChanged: () => {},
    });
    const stopFunction = gateway.onFunctionCall(() => {});

    stopStreaming();
    stopFunction();
    expect(unsubscribed).toEqual(["text", "end", "conversation", "function"]);
  });
});
