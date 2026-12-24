import { app, protocol } from "electron";
import { APP_SCHEME } from "./app-documents.js";
import { EXTENSION_SCHEME } from "./extension-isolation/extension-sandbox.js";
import { WINDOW_SCHEME } from "./window-page.js";

/** Settings Electron only accepts before it is ready, and only once. */
export function configureBeforeReady(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: WINDOW_SCHEME,
      privileges: { standard: true, secure: true, codeCache: true },
    },
    { scheme: APP_SCHEME, privileges: { standard: true, secure: true } },
    {
      scheme: EXTENSION_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        corsEnabled: true,
        supportFetchAPI: true,
      },
    },
  ]);
  // Extensions never have a visible window. In the background macOS delays
  // their timers by a tenth of a second, and their answers when it is busy.
  app.commandLine.appendSwitch("disable-renderer-backgrounding");
}
