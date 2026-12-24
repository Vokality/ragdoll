import { parentPort } from "node:worker_threads";
import { runExtension } from "../extension-isolation/extension-runtime.js";

if (!parentPort) throw new Error("This file runs only as a worker.");
const port = parentPort;
runExtension({
  send: (text) => port.postMessage(text),
  receive: (listener) => {
    port.on("message", (text: string) => listener(text));
  },
});
