import { once } from "node:events";
import {
  app,
  autoUpdater as nativeUpdater,
  dialog,
  powerMonitor,
  shell,
} from "electron";
import updater from "electron-updater";
import { AppUpdateService, updateMode } from "./services/app-update-service.js";

const RELEASES = "https://github.com/Vokality/ragdoll/releases/latest";

/** electron-builder supplies the GitHub feed in the packaged app-update.yml. */
export function createAppUpdates() {
  const mode = updateMode(app.isPackaged, process.platform, process.env);
  if (!mode) return;
  // The Linux package job builds both formats. Only the running AppImage
  // may replace itself, even if the package directory also has a deb marker.
  const autoUpdater =
    process.platform === "linux" && mode === "automatic"
      ? new updater.AppImageUpdater()
      : updater.autoUpdater;
  autoUpdater.logger = null;
  autoUpdater.allowPrerelease = false;
  autoUpdater.allowDowngrade = false;
  autoUpdater.disableWebInstaller = true;
  // The service starts a download only for self-updating distributions.
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = mode === "automatic";

  // An OS shutdown can interrupt an installer halfway through replacing files.
  const deferInstall = () => {
    autoUpdater.autoInstallOnAppQuit = false;
  };
  if (process.platform === "win32")
    app.on("browser-window-created", (_event, window) => {
      window.once("session-end", deferInstall);
    });
  if (process.platform === "linux") powerMonitor.once("shutdown", deferInstall);

  return new AppUpdateService(app.getVersion(), mode, {
    async check() {
      const result = await autoUpdater.checkForUpdates();
      if (!result) throw new Error("Updates are unavailable.");
      return result.isUpdateAvailable ? result.updateInfo.version : null;
    },
    async download() {
      if (process.platform !== "darwin") {
        await autoUpdater.downloadUpdate();
        return;
      }
      // On Mac the ZIP download finishes before Squirrel verifies and stages it.
      const controller = new AbortController();
      try {
        await Promise.all([
          once(nativeUpdater, "update-downloaded", {
            signal: controller.signal,
          }),
          autoUpdater.downloadUpdate(),
        ]);
      } finally {
        controller.abort();
      }
    },
    openReleases: () => shell.openExternal(RELEASES),
    quit: () => app.quit(),
    install() {
      if (!autoUpdater.autoInstallOnAppQuit) return app.quit();
      autoUpdater.once("error", () => {
        autoUpdater.autoInstallOnAppQuit = false;
        dialog.showErrorBox(
          "Lumen couldn't install the update",
          "Reopen Lumen and try again in Settings. Your conversations are saved.",
        );
        app.quit();
      });
      autoUpdater.quitAndInstall(true, true);
    },
  });
}
