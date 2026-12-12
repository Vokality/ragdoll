import { registerHostContextIpc } from "../electron/ipc/register-ipc.js";
import { HostContextService } from "../electron/services/host-context-service.js";
import assert from "node:assert/strict";
import { BrowserWindow, ipcMain } from "electron";
import { IpcRegistrar } from "../electron/ipc/registrar.js";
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
  const chat = new ChatApplicationService(
    createInMemoryStorageRepository(),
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
  registerChatIpc(registrar, chat, activity);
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
    const end = activity.begin("lookup", search);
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
    end();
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
      const sent = await api.sendMessage("Check");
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
    console.log(
      "PASS: real preload and chat IPC preserve message IDs across progress, streaming and persistence",
    );
  } finally {
    host.destroy();
    await chat.destroy();
    await registrar.dispose();
    events.detach(window);
    window.destroy();
  }
}
