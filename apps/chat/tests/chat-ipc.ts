import { AttachmentRepository } from "../electron/infrastructure/attachment-repository.js";
import { AttachmentService } from "../electron/services/attachment-service.js";
import { MessageMaterialService } from "../electron/services/message-material-service.js";
import { ReferenceService } from "../electron/services/reference-service.js";
import { registerHostContextIpc } from "../electron/ipc/register-ipc.js";
import { HostContextService } from "../electron/services/host-context-service.js";
import assert from "node:assert/strict";
import { join } from "node:path";
import { app, BrowserWindow, ipcMain } from "electron";
import { IpcRegistrar } from "../electron/ipc/registrar.js";
import { createSlotState } from "@vokality/ragdoll-extensions";
import { ConversationViewService } from "../electron/services/conversation-view-service.js";
import { ConversationAppService } from "../electron/services/conversation-app-service.js";
import { registerChatIpc } from "../electron/ipc/register-chat-ipc.js";
import { ChatApplicationService } from "../electron/services/chat-application-service.js";
import { ToolActivityService } from "../electron/services/tool-activity-service.js";
import { RendererEventService } from "../electron/services/renderer-event-service.js";
import { configuredAgent } from "../electron/test-support/configured-agent.js";
import { createInMemoryStorageRepository } from "../electron/test-support/in-memory-storage-repository.js";

export async function verifyChatIpc(preload: string): Promise<void> {
  const window = new BrowserWindow({
    show: false,
    webPreferences: { preload, contextIsolation: true, sandbox: true },
  });
  const events = new RendererEventService();
  events.attach(window);
  const viewId = crypto.randomUUID();
  const executionId = crypto.randomUUID();
  const appId = crypto.randomUUID();
  const connectionId = crypto.randomUUID();
  const storage = createInMemoryStorageRepository();
  const attachments = new AttachmentService(
    new AttachmentRepository(join(app.getPath("userData"), "attachments")),
  );
  const references = new ReferenceService(
    {
      getReferenceProviders: () => [
        {
          extensionId: "demo",
          provider: {
            id: "notes",
            label: "Notes",
            icon: "bookmark",
            search: (query) => [{ id: "one", title: `Found ${query}` }],
            read: () => ({ title: "Groceries", text: "Milk" }),
          },
        },
      ],
    },
    console,
  );
  const chat = new ChatApplicationService(
    storage,
    new MessageMaterialService(attachments, references),
    configuredAgent({
      async runUserTurn(_key, _conversation, turn) {
        turn.onText("Checking.");
        await turn.onMessage({ content: "Checking.", phase: "commentary" });
        turn.onText(" Done.");
        await turn.onMessage({ content: "Done.", phase: "final_answer" });
      },
      async runEventTurn() {
        return { disposition: "silent" };
      },
    }),
    (conversation) => events.conversationChanged(conversation),
    (error) => {
      throw error;
    },
  );
  const registrar = new IpcRegistrar(
    ipcMain,
    (event) => event.sender === window.webContents,
  );
  const shown = Promise.withResolvers<void>();
  const activity = new ToolActivityService((next) => {
    events.toolActivityChanged(next);
    if (next) shown.resolve();
  });
  const state = createSlotState(
    {
      badge: null,
      visible: true,
      panel: {
        type: "list",
        title: "Water",
        items: [{ id: "add", label: "Add", onClick: () => state.setBadge(1) }],
      },
    },
    (error) => {
      throw error;
    },
  );
  const views = new ConversationViewService(
    storage,
    { openView: async () => state },
    (change) => events.conversationViewChanged(change),
    console,
  );
  const mapTool = { name: "map", inputSchema: { type: "object" as const } };
  const apps = new ConversationAppService(
    storage,
    {
      list: () => [
        {
          id: connectionId,
          name: "Maps",
          enabled: true,
          allowedTools: [],
          allowedToolTitles: [],
          transport: "streamable-http",
          serverUrl: "https://maps.example/mcp",
          authentication: { type: "none" },
          status: "connected",
          toolCount: 1,
        },
      ],
      getTool: () => mapTool,
      reviewCall: () => ({ tool: mapTool, toolTitle: "Map", approval: null }),
      allowTool: async () => ({ success: true }),
      restore: async () => undefined,
      call: async (_id, name) => ({
        content: [{ type: "text", text: `${name} done` }],
      }),
      readResource: async (_id, uri) => ({
        contents: [
          { uri, mimeType: "text/html;profile=mcp-app", text: "<p>Map</p>" },
        ],
      }),
    },
    (id) => `lumen-app://${id}`,
    console,
  );
  registerChatIpc(
    registrar,
    chat,
    activity,
    views,
    apps,
    attachments,
    references,
  );
  let offline = false;
  const host = new HostContextService(
    () => ({ source: "battery", link: offline ? "offline" : "available" }),
    async () => ({ saver: "off", cost: "unknown" }),
    (value) => events.presentationChanged(value),
    () => {},
    () => {},
  );
  host.windowChanged({ visibility: "visible", focused: true });
  registerHostContextIpc(registrar, host);
  try {
    await window.loadURL(
      "data:text/html,<title>Chat identity IPC regression</title>",
    );
    const initialPolicy: unknown = await window.webContents.executeJavaScript(
      `window.electronAPI.getHostPresentation()`,
    );
    assert.deepEqual(initialPolicy, { offline: false, motion: "full" });
    offline = true;
    const nextPolicy: unknown = await window.webContents
      .executeJavaScript(`new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error("Missing offline status")),3000);
      const stop=window.electronAPI.onHostPresentationChanged(policy=>{clearTimeout(timer);stop();resolve(policy)});
      window.electronAPI.refreshConnectivity().catch(reject);
    })`);
    assert.deepEqual(nextPolicy, { offline: true, motion: "full" });
    await window.webContents.executeJavaScript(`
      window.slotNotifications = [];
      // A second listener acknowledges both sends. Executing JS is not an IPC delivery barrier.
      window.slotsDelivered = new Promise((resolve, reject) => {
        const deadline = setTimeout(() => reject(new Error("Missing slot notification")), 5000);
        let count = 0;
        const off = window.electronAPI.onExtensionSlotsChanged(() => {
          if (++count === 2) {
            off();
            clearTimeout(deadline);
            resolve();
          }
        });
      });
      const stopSlots = window.electronAPI.onExtensionSlotsChanged((...args) => {
        window.slotNotifications.push(args.length);
        stopSlots();
      });
      undefined;
    `);
    events.slotsChanged();
    events.slotsChanged();
    const slotPayloadSizes: unknown =
      await window.webContents.executeJavaScript(
        "window.slotsDelivered.then(() => window.slotNotifications)",
      );
    assert.deepEqual(
      slotPayloadSizes,
      [0],
      "A slot notification must omit the Electron event and honor unsubscribe",
    );
    const search = { label: "Searching the web", icon: "globe" } as const;
    const lookup = activity.begin("lookup", search);
    await shown.promise;
    const initial: unknown = await window.webContents.executeJavaScript(`
      window.activityChanges = [];
      window.activityCleared = new Promise((resolve,reject)=>{
        const deadline = setTimeout(()=>reject(new Error("Missing activity cleanup")),5000);
        window.stopActivity = window.electronAPI.onToolActivityChanged((...args) => {
          window.activityChanges.push(args);
          if(args[0]===null){clearTimeout(deadline); resolve();}
        });
      });
      window.electronAPI.getToolActivity();
    `);
    assert.deepEqual(initial, search);
    lookup.end();
    const changes: unknown = await window.webContents.executeJavaScript(`
      window.activityCleared.then(()=>{window.stopActivity(); return window.activityChanges;});
    `);
    assert.deepEqual(changes, [[null]]);
    const result: unknown = await window.webContents
      .executeJavaScript(`(async () => {
      const api = window.electronAPI;
      const chunks = [];
      const histories = [];
      const offText = api.onStreamingText((text, id) => chunks.push({ text, id }));
      const offHistory = api.onConversationChanged((history) => histories.push(history));
      const sent = await api.sendMessage({ id: "${crypto.randomUUID()}", content: "Check", attachmentIds: [], references: [] });
      const history = await api.getConversation();
      offText();
      offHistory();
      return [
        sent.success,
        chunks.length === 2 && history.length === 3,
        history.every(message => typeof message.id === "string" && message.id.length > 0),
        new Set(history.map(message => message.id)).size === 3,
        chunks[0].id === history[1].id && chunks[1].id === history[2].id,
        history[1].phase === "commentary" && history[2].phase === "final_answer",
        histories.at(-1).every((message, index) => message.id === history[index].id),
        chunks[1].text === " Done." && history[2].content === "Done."
      ];
    })()`);
    assert(
      Array.isArray(result) &&
        result.length === 8 &&
        result.every((check) => check === true),
      "Chat identity did not survive real preload, streaming and persisted IPC",
    );
    const materials: unknown = await window.webContents
      .executeJavaScript(`(async () => {
      const api = window.electronAPI;
      const refused = await api.addAttachment({
        name: "fake.png", mediaType: "image/png", data: new Uint8Array(20),
      }).then(() => "", (error) => error.message);
      const file = await api.addAttachment({
        name: "plan.md", mediaType: "text/plain",
        data: new TextEncoder().encode("Ship Friday"),
      });
      const [found] = await api.searchReferences("milk");
      const { extensionId, providerId, itemId } = found;
      const sent = await api.sendMessage({
        id: "${crypto.randomUUID()}",
        content: "Compare",
        attachmentIds: [file.id],
        references: [{ extensionId, providerId, itemId }],
      });
      const message = (await api.getConversation()).findLast(({ role }) => role === "user");
      return [
        refused === "“fake.png” isn’t a PNG or JPEG image.",
        found.title === "Found milk" && found.label === "Notes",
        sent.success,
        message.attachments[0].id === file.id,
        message.references[0].title === "Groceries" && !("text" in message.references[0]),
        (await api.getAttachmentPreview(file.id)) === null,
      ];
    })()`);
    assert.deepEqual(
      materials,
      [true, true, true, true, true, true],
      "Files and extension items did not survive the real preload",
    );
    await storage.update((draft) => {
      draft.conversation = [
        {
          kind: "tool-execution",
          id: executionId,
          call: { id: "call", name: "drink", arguments: "{}" },
          origin: { type: "user" },
          startedAt: 0,
          outcome: {
            status: "input-required",
            request: {
              kind: "approval",
              message: "Log a drink?",
              details: [],
              canRemember: false,
            },
          },
        },
        {
          kind: "view",
          id: viewId,
          executionId,
          createdAt: 0,
          label: "Water",
          source: {
            type: "extension",
            extensionId: "demo",
            viewId: "water",
            icon: "star",
            params: null,
          },
        },
        {
          kind: "view",
          id: appId,
          executionId,
          createdAt: 0,
          label: "Map",
          source: {
            type: "app",
            connectionId,
            toolName: "map",
            resourceUri: "ui://maps/view",
            arguments: { city: "Lisbon" },
            result: { content: [] },
          },
        },
      ];
    });
    const interactive: unknown = await window.webContents
      .executeJavaScript(`(async () => {
      const api = window.electronAPI;
      const [question, view] = await api.getConversation();
      const changed = new Promise((resolve, reject) => {
        const deadline = setTimeout(() => reject(new Error("Missing view update")), 5000);
        const off = api.onConversationViewChanged((change) => {
          clearTimeout(deadline); off(); resolve(change);
        });
      });
      const before = await api.getConversationView(view.id);
      const acted = await api.executeViewAction(view.id, { actionType: "item-click", actionId: "add" });
      const after = await changed;
      const target = { executionId: question.executionId, index: question.index };
      const answered = await api.answerQuestion(target, { action: "decline" });
      const repeated = await api.answerQuestion(target, { action: "decline" });
      const rejected = await api.answerQuestion(target, { action: "submit" }).then(() => false, () => true);
      return [
        before.badge === null && before.panel.items[0].canClick === true,
        acted.success,
        after.id === view.id && after.state.badge === 1,
        answered.success,
        !repeated.success,
        rejected,
      ];
    })()`);
    assert.deepEqual(
      interactive,
      [true, true, true, true, true, true],
      "A conversation view or question did not work through the real preload",
    );
    const running: unknown = await window.webContents
      .executeJavaScript(`(async () => {
      const api = window.electronAPI;
      const item = (await api.getConversation()).find(({ type }) => type === "app");
      const opened = await api.openConversationApp(item.id);
      const called = await api.callAppTool(item.id, { name: "zoom", arguments: { level: 2 } });
      const resource = await api.readAppResource(item.id, "ui://maps/icons");
      await api.updateAppContext(item.id, { structuredContent: { zoom: 2 } });
      const rejected = await api.updateAppContext(item.id, { secret: 1 }).then(() => false, () => true);
      return [
        item.type === "app" && Object.keys(item).length === 4,
        opened.status === "ready" && opened.app.arguments.city === "Lisbon",
        called.status === "completed" && called.result.content[0].text === "zoom done",
        resource.contents[0].uri === "ui://maps/icons",
        rejected,
      ];
    })()`);
    assert.deepEqual(
      running,
      [true, true, true, true, true],
      "A conversation app did not work through the real preload",
    );
    assert.equal(
      apps.getContexts()[0]?.json,
      '{"structuredContent":{"zoom":2}}',
    );
    console.log(
      "PASS: conversation apps open, call tools and share their state through the real preload",
    );
    console.log(
      "PASS: conversation views update and questions are answered once through the real preload",
    );
    console.log(
      "PASS: real preload and chat IPC preserve message IDs across progress, streaming and persistence",
    );
  } finally {
    views.destroy();
    host.destroy();
    await chat.destroy();
    await registrar.dispose();
    events.detach(window);
    window.destroy();
  }
}
