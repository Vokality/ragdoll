import {
  app,
  BrowserWindow,
  type Event as ElectronEvent,
  type WebContents,
} from "electron";
import { LumenApplication } from "../electron/lumen-application.js";
import { createMainProcessConfig } from "../electron/main-process-config.js";

export async function verifyProductionRenderer(
  preloadPath: string,
  rendererHtmlPath: string,
): Promise<void> {
  const config = createMainProcessConfig(app, app.getAppPath());
  const application = await LumenApplication.create({
    ...config,
    isDevelopment: false,
    preloadPath,
    rendererHtmlPath,
  });
  const captureErrors = (_event: ElectronEvent, contents: WebContents) => {
    contents.on("console-message", (details) => {
      if (details.level === "error")
        console.error(`Production renderer: ${details.message}`);
    });
    contents.on("preload-error", (_event, path, error) =>
      console.error(`Preload ${path}:`, error),
    );
  };
  app.on("web-contents-created", captureErrors);
  try {
    await application.createWindow();
    const window = BrowserWindow.getAllWindows()[0];
    if (!window) throw new Error("Production renderer did not create a window");
    const result: unknown = await window.webContents.executeJavaScript(`
      new Promise((resolve, reject) => {
        const deadline = setTimeout(() => { observer.disconnect(); reject(new Error("Production setup did not render: " + document.body.innerText)); }, 10000);
        const read = () => {
          if (!document.querySelector('input[type="password"]')) return;
          clearTimeout(deadline);
          observer.disconnect();
          resolve({
            protocol: location.protocol,
            styles: document.styleSheets.length,
            hasProvider: document.body.textContent.includes("OpenAI"),
            policy: document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content,
          });
        };
        const observer = new MutationObserver(read);
        observer.observe(document.body, { childList: true, subtree: true });
        read();
      })
    `);
    if (
      typeof result !== "object" ||
      result === null ||
      !("protocol" in result) ||
      result.protocol !== "file:" ||
      !("styles" in result) ||
      typeof result.styles !== "number" ||
      result.styles === 0 ||
      !("hasProvider" in result) ||
      !result.hasProvider ||
      !("policy" in result) ||
      typeof result.policy !== "string" ||
      !result.policy.includes("script-src 'self';") ||
      !result.policy.includes("connect-src 'self';") ||
      !result.policy.includes("frame-src lumen-app:;") ||
      result.policy.includes("blob:")
    ) {
      throw new Error(`Production renderer failed: ${JSON.stringify(result)}`);
    }
    const framesOK: unknown = await window.webContents.executeJavaScript(`
      (async () => {
        const blocked = [];
        // Chromium reports a blocked frame separately from the frame's load event.
        const reported = new Promise((resolve) => {
          document.addEventListener("securitypolicyviolation", (event) => { blocked.push(event.blockedURI); resolve(); });
          setTimeout(resolve, 5000);
        });
        const open = (src) => new Promise((resolve) => {
          const frame = document.createElement("iframe");
          frame.addEventListener("load", () => { frame.remove(); resolve(); }, { once: true });
          frame.src = src;
          document.body.append(frame);
        });
        await open("lumen-app://missing/");
        await open("https://example.invalid/");
        await reported;
        return blocked.length === 1 && blocked[0].startsWith("https://example.invalid");
      })()
    `);
    if (framesOK !== true)
      throw new Error("Production page must frame only conversation apps");
    const slotsOK: unknown = await window.webContents.executeJavaScript(`
      (async () => {
        const api = window.electronAPI;
        const timer = async () => {
          const slots = await api.getExtensionSlots();
          const { slotId, instanceId } = slots.find(slot => slot.extensionId === "pomodoro");
          return { slotId, instanceId };
        };
        const original = await timer();
        const disabled = await api.getDisabledExtensions();
        const start = {actionType: "panel-action", actionId: "start"};
        await api.setDisabledExtensions([...disabled,"pomodoro"]);
        await api.setDisabledExtensions(disabled);
        const current = await timer();
        if (original.instanceId === current.instanceId || await api.getSlotState(original) !== null) return false;
        if ((await api.executeSlotAction(original, start)).success) return false;
        const updates = [];
        const off = api.onSlotStateChanged(event => updates.push(event));
        try {
          const started = await api.executeSlotAction(current, start);
          const running = await api.getSlotState(current);
          const reset = await api.executeSlotAction(current,{actionType:"panel-action",actionId:"reset"});
          return started.success && reset.success &&
            running.panel.actions.some(action => action.id === "pause") &&
            updates.some(event => event.instanceId === current.instanceId && event.slotId === current.slotId);
        } finally {
          off();
        }
      })()
    `);
    if (slotsOK !== true)
      throw new Error("Production slot routing failed across reactivation");
    console.log(
      "PASS: real extension reload rejects stale controls and routes timer actions and events through preload",
    );
    console.log(
      "PASS: Bun production HTML loads scripts, styles, and real provider setup through file:// and the isolated preload",
    );
  } finally {
    app.off("web-contents-created", captureErrors);
    for (const window of BrowserWindow.getAllWindows()) window.destroy();
    await application.destroy();
  }
}
