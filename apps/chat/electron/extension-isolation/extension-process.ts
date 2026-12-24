import type { RpcPort } from "./rpc.js";

/** The files of one installed extension. */
export interface ExtensionCode {
  packagePath: string;
  /** The module that exports `createExtension`, inside the package. */
  modulePath: string;
}

/** Where the code of one extension runs, apart from the app. */
export interface ExtensionProcess extends RpcPort {
  /** What the process imports to load the extension. */
  readonly moduleUrl: string;
  /** Settles once it has ended, with the reason if one is known. */
  readonly ended: Promise<Error | undefined>;
  /** Marks whether the app is actively waiting on a call in this process. */
  setBusy?(busy: boolean): void;
  /** Ends the process if its total memory has grown past its limit. */
  checkMemory?(): void;
  /** Ends it at once, even in an endless loop. */
  end(): void;
}

export type StartExtensionProcess = (code: ExtensionCode) => ExtensionProcess;
