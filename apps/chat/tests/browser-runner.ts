import { verifyDesignSystem } from "./design-system.js";
import {
  browserPages,
  conversationAppPage,
  designSystemPage,
} from "./browser-pages.js";
import { configureBeforeReady } from "../electron/before-ready.js";
import { verifyConversationApp } from "./conversation-app-window.js";
import { verifyProductionRenderer } from "./production-renderer.js";
import { app, BrowserWindow } from "electron";
import { verifyProviderIpc } from "./provider-ipc.js";
import { verifyChatIpc } from "./chat-ipc.js";
import { verifyExtensionIsolation } from "./extension-isolation.js";
import { verifyWindowLoadRecovery } from "./window-lifecycle.js";

const origin = process.env.RAGDOLL_TEST_ORIGIN;
const profile = process.env.RAGDOLL_TEST_PROFILE;
const preload = process.env.RAGDOLL_TEST_PRELOAD;
const renderer = process.env.RAGDOLL_TEST_RENDERER;
const extensionPagePath = process.env.RAGDOLL_TEST_EXTENSION_PAGE;
const extensionPreloadPath = process.env.RAGDOLL_TEST_EXTENSION_PRELOAD;
if (
  !origin ||
  new URL(origin).hostname !== "127.0.0.1" ||
  !profile ||
  !preload ||
  !renderer ||
  !extensionPagePath ||
  !extensionPreloadPath
) {
  throw new Error("Run browser tests through the test:browser script");
}
app.setPath("userData", profile);
configureBeforeReady();
// The suite opens real windows. Never take the keyboard from whoever is working.
if (process.platform === "darwin") app.setActivationPolicy("prohibited");
app.on("window-all-closed", () => {});

async function run(): Promise<void> {
  const startupDeadline = setTimeout(() => {
    console.error("Electron did not become ready within 30 seconds");
    app.exit(1);
  }, 30_000);
  await app.whenReady();
  clearTimeout(startupDeadline);
  // The checks before the first page have no deadline of their own.
  setTimeout(() => {
    console.error("The browser tests did not finish within 5 minutes");
    app.exit(1);
  }, 5 * 60_000);
  await verifyWindowLoadRecovery();
  if (!extensionPagePath || !extensionPreloadPath)
    throw new Error("Missing extension page");
  const extensionPaths = { extensionPagePath, extensionPreloadPath };
  await verifyExtensionIsolation(extensionPaths);
  if (!preload) throw new Error("Missing test preload");
  if (!renderer) throw new Error("Missing production renderer");
  await verifyProductionRenderer(preload, renderer, extensionPaths);
  await verifyProviderIpc(preload);
  await verifyChatIpc(preload);
  const ignoredBrowserError =
    "ResizeObserver loop completed with undelivered notifications.";
  const allowConsoleErrors = new Set([
    "apps/chat/tests/contained-failures.html",
  ]);
  for (const page of browserPages) {
    const window = new BrowserWindow({
      // Linux still delivers hidden-window animation frames at 1 Hz despite
      // backgroundThrottling: false. Map the window onto Xvfb for real timing.
      show: process.platform === "linux",
      width: page.endsWith("app-layout.html") ? 400 : 800,
      height: page.endsWith("app-layout.html") ? 600 : 900,
      useContentSize: true,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        backgroundThrottling: false,
      },
    });
    // A page that fails while loading never reports a result, only this.
    const errors: string[] = [];
    window.webContents.on("console-message", ({ level, message }) => {
      if (level === "error" && message !== ignoredBrowserError) {
        errors.push(message);
      }
    });
    const deadline = setTimeout(() => {
      console.error(`${page}: timed out after 30 seconds`, ...errors);
      app.exit(1);
    }, 30_000);
    try {
      await window.loadURL(new URL(page, `${origin}/`).href);
      if (page === designSystemPage) {
        await verifyDesignSystem(window);
        if (errors.length > 0) {
          throw new Error(
            `${page}: unexpected console error(s): ${errors.join(" | ")}`,
          );
        }
        console.log(
          "PASS: design system layout, nested menu keyboard navigation and focus restoration",
        );
        continue;
      }
      if (page === conversationAppPage) {
        await verifyConversationApp(window);
        console.log(
          "PASS: a sandboxed app runs, asks for approval and cannot reach Lumen, other apps or undeclared addresses",
        );
        continue;
      }
      const result: unknown = await window.webContents.executeJavaScript(`
        new Promise((resolve, reject) => {
          const cleanup = () => {
            observer.disconnect();
            window.removeEventListener("error", onError);
          };
          const onError = (event) => {
            if (event.message === ${JSON.stringify(ignoredBrowserError)}) return;
            cleanup();
            reject(new Error(event.message));
          };
          const read = () => {
            const result = document.getElementById("result")?.textContent ?? "";
            if (result.startsWith("PASS:") || result.startsWith("FAIL:")) {
              cleanup();
              resolve(result);
            }
          };
          const observer = new MutationObserver(read);
          observer.observe(document.body, {childList:true,subtree:true,characterData:true});
          window.addEventListener("error", onError);
          read();
        })
      `);
      if (typeof result !== "string" || !result.startsWith("PASS:")) {
        throw new Error(`${page}: ${String(result)}`);
      }
      if (!allowConsoleErrors.has(page) && errors.length > 0) {
        throw new Error(
          `${page}: unexpected console error(s): ${errors.join(" | ")}`,
        );
      }
      console.log(`${page}: ${result}`);
    } finally {
      clearTimeout(deadline);
      if (!window.isDestroyed()) window.destroy();
    }
  }
  console.log(
    `Verified ${browserPages.length} browser regressions in Electron.`,
  );
}
void run().then(
  () => app.exit(0),
  (error) => {
    console.error(error);
    app.exit(1);
  },
);
