import {
  app,
  BrowserWindow,
  type Event as ElectronEvent,
  type WebContents,
} from "electron";
import { LumenApplication } from "../electron/lumen-application.js";
import {
  createMainProcessConfig,
  type MainProcessConfig,
} from "../electron/main-process-config.js";
import { firstPartyIds } from "../shared/first-party.js";
import { writeTestPackage } from "../electron/test-support/test-extension-package.js";

export async function verifyProductionRenderer(
  preloadPath: string,
  rendererPath: string,
  extensionPaths: Pick<
    MainProcessConfig,
    "extensionPagePath" | "extensionPreloadPath"
  >,
): Promise<void> {
  const config = createMainProcessConfig(app, app.getAppPath());
  // This one never finishes starting. The window, the other extensions and
  // quitting must not wait for it.
  await writeTestPackage(config.userExtensionsPath, {
    id: "never-ready",
    activate: "await new Promise(() => {});",
  });
  const started = performance.now();
  const application = await LumenApplication.create({
    ...config,
    isDevelopment: false,
    preloadPath,
    rendererPath,
    ...extensionPaths,
  });
  if (!application) throw new Error("Saved data could not be read");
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
    const opened = performance.now() - started;
    // First launch also unpacks the 8 bundled archives on disk; waiting for
    // `never-ready` would take at least its 15_000 ms activation deadline.
    if (opened > 12_000)
      throw new Error(`A slow extension delayed the window: ${opened} ms`);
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
      result.protocol !== "lumen:" ||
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
    const reads: unknown = await window.webContents.executeJavaScript(`
      Promise.all(["./index.html", "./missing.js", "./..%2fpackage.json", "lumen://other/index.html", "file:///etc/hosts"].map((address) => new Promise((resolve) => {
        const request = new XMLHttpRequest();
        request.onloadend = () => resolve(request.status === 200 && request.responseText.length > 0);
        request.open("GET", address);
        request.send();
      })))
    `);
    if (JSON.stringify(reads) !== "[true,false,false,false,false]")
      throw new Error(`The page could read ${JSON.stringify(reads)}`);
    const slotsOK: unknown = await window.webContents.executeJavaScript(`
      (async () => {
        const api = window.electronAPI;
        // Every bundled extension has to start in its sandbox, not only the timer.
        const missing = new Set(${JSON.stringify(firstPartyIds)});
        for (let attempt = 0; missing.size > 0; attempt++) {
          if (attempt === 400) throw new Error("Never started: " + [...missing].join(", "));
          for (const { extensionId } of await api.getExtensionSlots()) missing.delete(extensionId);
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        const timer = async () => {
          for (let attempt = 0; attempt < 400; attempt++) {
            const slots = await api.getExtensionSlots();
            const slot = slots.find(slot => slot.extensionId === "pomodoro");
            if (slot) return { slotId: slot.slotId, instanceId: slot.instanceId };
            await new Promise(resolve => setTimeout(resolve, 50));
          }
          throw new Error("The timer never loaded");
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
      "PASS: every bundled extension starts; real extension reload rejects stale controls and routes timer actions and events through preload",
    );
    console.log(
      "PASS: Bun production HTML loads scripts, styles, and real provider setup through its own scheme and the isolated preload, and can read no other file",
    );
  } finally {
    app.off("web-contents-created", captureErrors);
    for (const window of BrowserWindow.getAllWindows()) window.destroy();
    await application.destroy();
  }
  // An extension that is still starting must not delay startup or quitting either.
  const warmStart = performance.now();
  const starting = await LumenApplication.create({
    ...config,
    isDevelopment: false,
    preloadPath,
    rendererPath,
    ...extensionPaths,
  });
  if (!starting) throw new Error("Saved data could not be read");
  const warmMs = Math.round(performance.now() - warmStart);
  if (warmMs > 5_000)
    throw new Error(`A slow extension delayed warm startup: ${warmMs} ms`);
  const quit = performance.now();
  await starting.destroy();
  const quitMs = Math.round(performance.now() - quit);
  if (quitMs > 5_000)
    throw new Error(`A starting extension delayed quitting: ${quitMs} ms`);
  console.log(
    "PASS: an extension that never starts delays neither the window nor quitting",
  );
}
