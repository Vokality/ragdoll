import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import type { StartExtensionProcess } from "../extension-isolation/extension-process.js";

/**
 * Stands in for the sandbox, which only exists in Electron: the same runtime
 * in a worker thread. An extension can call `process.exit()` here to crash.
 */
export const startWorkerProcess: StartExtensionProcess = ({ modulePath }) => {
  const worker = new Worker(
    new URL("./worker-process-entry.ts", import.meta.url),
    { stdout: true, stderr: true },
  );
  let failure: Error | undefined;
  worker.on("error", (error) => {
    failure ??= error instanceof Error ? error : new Error(String(error));
  });
  return {
    moduleUrl: pathToFileURL(modulePath).href,
    ended: new Promise((resolve) => {
      worker.on("exit", () => resolve(failure));
    }),
    send: (text) => worker.postMessage(text),
    receive: (listener) => {
      worker.on("message", (text: string) => listener(text));
    },
    end: () => void worker.terminate(),
  };
};
