/** Starts the runtime in the sandboxed page that the app opens for an extension. */
import { runExtension } from "./extension-runtime.js";
import { keepOnlySafeFeatures } from "./page-features.js";

keepOnlySafeFeatures();

addEventListener(
  "message",
  ({ ports: [port] }) => {
    if (!port) return;
    const reportError = runExtension({
      send: (text) => port.postMessage(text),
      receive: (listener) => {
        port.onmessage = ({ data }: MessageEvent<string>) => listener(data);
      },
    });
    // One forgotten `catch` should not end an extension that otherwise works.
    addEventListener("unhandledrejection", (event) => {
      event.preventDefault();
      reportError(event.reason);
    });
    addEventListener("error", (event) => {
      event.preventDefault();
      reportError(event.error);
    });
  },
  { once: true },
);
