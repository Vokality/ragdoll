import { ipcRenderer } from "electron";
import { EXTENSION_CONNECT_CHANNEL } from "../../shared/ipc.js";

/** Hands the page its connection to the app. The page reaches nothing else. */
ipcRenderer.once(EXTENSION_CONNECT_CHANNEL, ({ ports }) =>
  window.postMessage(null, "*", ports),
);
