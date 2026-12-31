import { app } from "electron";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { configureBeforeReady } from "./before-ready.js";
import { createAppUpdates } from "./app-updates.js";
import { LumenApplication } from "./lumen-application.js";
import { createMainProcessConfig } from "./main-process-config.js";
import { QuitCoordinator } from "./services/quit-coordinator.js";
import { reportFailedStart } from "./system-dialogs.js";

const moduleDirectory = dirname(fileURLToPath(import.meta.url));
let application: LumenApplication | null = null;
let updates: ReturnType<typeof createAppUpdates>;
let initialization = Promise.resolve();
let destroyed = false;

async function destroyApplication(): Promise<void> {
  if (destroyed || !application) return;
  destroyed = true;
  const current = application;
  application = null;
  await current.destroy();
}

const shutdown = new QuitCoordinator(
  async () => {
    updates?.stop();
    await initialization;
    await destroyApplication();
  },
  () => (updates ? updates.finishQuit() : app.quit()),
  (error) => reportFailure("Application shutdown failed", error),
);

function reportFailure(context: string, error: unknown): void {
  console.error(context, error);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  configureBeforeReady();
  app.on("before-quit", shutdown.beforeQuit);
  app.on("second-instance", () => {
    if (!shutdown.isQuitting) application?.focusWindow();
  });

  initialization = app
    .whenReady()
    .then(async () => {
      if (shutdown.isQuitting) return;
      const config = createMainProcessConfig(app, moduleDirectory);
      app.dock?.setIcon(config.appIconPath);
      updates = createAppUpdates();
      const created = await LumenApplication.create(config, updates);
      if (shutdown.isQuitting) {
        await created?.destroy();
        return;
      }
      application = created;
      if (!application) {
        app.quit();
        return;
      }
      await application.createWindow();

      app.on("activate", () => {
        if (!shutdown.isQuitting && !application?.hasWindow()) {
          void application
            ?.createWindow()
            .catch((error: unknown) =>
              reportFailure("Window creation failed", error),
            );
        }
      });
    })
    .catch((error: unknown) => {
      reportFailure("Lumen startup failed", error);
      reportFailedStart(error);
      app.quit();
    });
}

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
