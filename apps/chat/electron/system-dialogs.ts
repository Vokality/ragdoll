import { app, BrowserWindow, dialog } from "electron";
import type { UnreadableStorageError } from "./infrastructure/storage-repository.js";
import type { AskToReload } from "./services/window-service.js";
import type { ConfirmStdioLaunch } from "./services/stdio-launch.js";

/*
 * Native dialogs for recovery and for decisions the renderer cannot authorize.
 * One without a window stays open until the user answers it.
 * Everything else is said in the window.
 */

export const confirmStdioLaunch: ConfirmStdioLaunch = async (
  launch,
  names,
  signal,
) => {
  // A parent window lets macOS dismiss the prompt when the connection is cancelled.
  const window = BrowserWindow.getFocusedWindow();
  if (!window || signal.aborted) return false;
  const { response } = await dialog.showMessageBox(window, {
    type: "warning",
    message: "Allow this program to run on your computer?",
    detail: [
      "This program runs with your permissions and can read or change files. Only run a command you trust.",
      JSON.stringify(launch, null, 2),
      names.length ? `Environment variables: ${names.join(", ")}` : "",
      "Lumen may start the program again to check that it works or to reconnect. Disconnect to take back permission.",
    ]
      .filter(Boolean)
      .join("\n\n"),
    buttons: ["Cancel", "Allow and run"],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
    signal,
  });
  return response === 1;
};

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
