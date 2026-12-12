import type { EventChannel, EventArgs } from "../../shared/ipc.js";
import type { WebContents } from "electron";

/** Renderer delivery is optional once its owning window has been closed. */
export function sendRendererEvent<C extends EventChannel>(
  contents: Pick<WebContents, "isDestroyed" | "send">,
  channel: C,
  ...args: EventArgs<C>
): void {
  if (!contents.isDestroyed()) contents.send(channel, ...args);
}
