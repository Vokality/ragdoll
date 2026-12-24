import { app, dialog } from "electron";
import type { UnreadableStorageError } from "./infrastructure/storage-repository.js";
import type { AskToReload } from "./services/window-service.js";

/*
 * Native dialogs for when Lumen's own window is not there or does not work.
 * One without a window stays open until the user answers it.
 * Everything else is said in the window.
 */

export async function askAboutUnreadableStorage(
  error: UnreadableStorageError,
): Promise<"start-empty" | "quit"> {
  console.error(error);
  const { response } = await dialog.showMessageBox({
    type: "error",
    message: "Lumen can’t read your saved data",
    detail: `The file may be damaged, or saved by a newer version of Lumen. If you used a newer version before, quit and install it again.\n\nIf you start without it, Lumen opens with no chat, settings, memory or keys. Your file and attachments stay in this folder under new names:\n${app.getPath("userData")}`,
    buttons: ["Quit", "Start Without It"],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  });
  return response === 1 ? "start-empty" : "quit";
}

export const askAboutWindow: AskToReload = async (
  window,
  problem,
  recovered,
) => {
  const { response } = await dialog.showMessageBox(window, {
    type: "warning",
    message:
      problem === "unresponsive"
        ? "Lumen’s window isn’t responding"
        : "Lumen’s window keeps closing",
    detail:
      "Reload the window to continue. Your chat is saved, but a message you haven’t sent is lost.",
    buttons: [
      "Reload",
      problem === "unresponsive" ? "Keep Waiting" : "Not Now",
    ],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
    signal: recovered,
  });
  return response === 0;
};

export function reportFailedStart(error: unknown): void {
  dialog.showErrorBox(
    "Lumen couldn’t start",
    `${error instanceof Error ? error.message : String(error)}\n\nNothing was deleted. Try opening Lumen again.`,
  );
}
