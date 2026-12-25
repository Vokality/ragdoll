import { describe, expect, it } from "bun:test";
import type { IpcMain } from "electron";
import { IPC_CHANNELS } from "../../shared/ipc.js";
import type { AttachmentService } from "../services/attachment-service.js";
import type { ChatApplicationService } from "../services/chat-application-service.js";
import type { ConversationAppService } from "../services/conversation-app-service.js";
import type { ConversationViewService } from "../services/conversation-view-service.js";
import type { ReferenceService } from "../services/reference-service.js";
import type { ToolActivityService } from "../services/tool-activity-service.js";
import { IpcRegistrar } from "./registrar.js";
import { registerChatIpc } from "./register-chat-ipc.js";

describe("registerChatIpc", () => {
  it("validates view IDs, ui:// app resource URIs, and renderer authorization", async () => {
    const handlers = new Map<string, Parameters<IpcMain["handle"]>[1]>();
    let authorized = true;
    const registrar = new IpcRegistrar(
      {
        handle: (channel, handler) => {
          handlers.set(channel, handler);
        },
        removeHandler: (channel) => {
          handlers.delete(channel);
        },
      },
      () => authorized,
    );

    const readUris: string[] = [];
    const apps = {
      open: async () => ({
        status: "unavailable" as const,
        reason: "offline",
        canRetry: false,
      }),
      callTool: async () => ({ status: "failed" as const, error: "no" }),
      readResource: async (_id: string, uri: string) => {
        readUris.push(uri);
        return { contents: [] };
      },
      updateContext: async () => undefined,
    } as unknown as ConversationAppService;

    registerChatIpc(
      registrar,
      {
        getConversation: async () => [],
        clearConversation: async () => ({ success: true as const }),
        sendMessage: async () => ({ success: true as const }),
        answerQuestion: async () => ({ success: true as const }),
        cancelActiveTurn: () => ({ success: true as const }),
      } as unknown as ChatApplicationService,
      { snapshot: () => null } as unknown as ToolActivityService,
      {
        getState: async () => null,
        execute: async () => ({ success: true as const }),
      } as unknown as ConversationViewService,
      apps,
      {
        add: async () => ({
          id: "00000000-0000-4000-8000-000000000000",
          name: "a.txt",
          kind: "text" as const,
          mediaType: "text/plain",
          size: 1,
        }),
        discard: async () => undefined,
        preview: async () => null,
      } as unknown as AttachmentService,
      { search: async () => [] } as unknown as ReferenceService,
    );

    const invoke = (channel: string, ...args: unknown[]): unknown => {
      const handler = handlers.get(channel);
      if (!handler) throw new Error(`Missing handler for ${channel}`);
      return Reflect.apply(handler, undefined, [{ sender: {} }, ...args]);
    };

    const viewId = "11111111-1111-4111-8111-111111111111";
    await invoke(IPC_CHANNELS.readAppResource, viewId, "ui://atlas/view");
    expect(readUris).toEqual(["ui://atlas/view"]);

    expect(() =>
      invoke(IPC_CHANNELS.readAppResource, viewId, "file:///etc/passwd"),
    ).toThrow();
    expect(() =>
      invoke(IPC_CHANNELS.readAppResource, viewId, "https://example.com/a"),
    ).toThrow();
    expect(() =>
      invoke(IPC_CHANNELS.openConversationApp, "not-a-uuid"),
    ).toThrow();
    expect(() =>
      invoke(IPC_CHANNELS.discardAttachment, "not-a-uuid"),
    ).toThrow();

    authorized = false;
    expect(() => invoke(IPC_CHANNELS.clearConversation)).toThrow(
      "Unauthorized",
    );

    await registrar.dispose();
    expect(handlers.size).toBe(0);
  });
});
