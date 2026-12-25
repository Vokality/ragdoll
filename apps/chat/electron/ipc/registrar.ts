import type {
  RequestChannel,
  RequestArgs,
  RequestResult,
} from "../../shared/ipc.js";
import type { IpcMain, IpcMainInvokeEvent } from "electron";

// The channel fixes the argument list, but only a handler's parser can trust the data.
type Unvalidated<T extends unknown[]> = { [K in keyof T]: unknown };

export class IpcRegistrar {
  private readonly channels: RequestChannel[] = [];
  private readonly pending = new Set<Promise<unknown>>();
  private disposed = false;

  private readonly ipc: Pick<IpcMain, "handle" | "removeHandler">;
  private readonly authorize: (event: IpcMainInvokeEvent) => boolean;

  constructor(
    ipc: Pick<IpcMain, "handle" | "removeHandler">,
    authorize: (event: IpcMainInvokeEvent) => boolean,
  ) {
    this.ipc = ipc;
    this.authorize = authorize;
  }

  handle<C extends RequestChannel>(
    channel: C,
    handler: (
      event: IpcMainInvokeEvent,
      ...args: Unvalidated<RequestArgs<C>>
    ) => RequestResult<C> | Promise<RequestResult<C>>,
  ): void {
    if (this.disposed) throw new Error("IPC registrar is disposed");
    this.ipc.handle(channel, (event, ...args: Unvalidated<RequestArgs<C>>) => {
      if (this.disposed) throw new Error("IPC registrar is disposed");
      if (!this.authorize(event)) throw new Error("Unauthorized IPC sender");
      const result = Promise.resolve().then(() => handler(event, ...args));
      this.pending.add(result);
      void result.then(
        () => this.pending.delete(result),
        () => this.pending.delete(result),
      );
      return result;
    });
    this.channels.push(channel);
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    for (const channel of this.channels) this.ipc.removeHandler(channel);
    this.channels.length = 0;
    await Promise.allSettled(this.pending);
  }
}
