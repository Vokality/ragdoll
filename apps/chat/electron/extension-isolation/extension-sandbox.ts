import {
  app,
  MessageChannelMain,
  net,
  session,
  WebContentsView,
  type Certificate,
  type Event,
  type ProcessMetric,
  type Session,
  type WebContents,
} from "electron";
import { readFile } from "node:fs/promises";
import { basename, extname, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { EXTENSION_CONNECT_CHANNEL } from "../../shared/ipc.js";
import { createRateLimit } from "../rate-limit.js";
import {
  restrictNetwork,
  startExtensionEgressProxy,
  type ExtensionEgressProxy,
} from "./extension-network.js";
import type { ExtensionCode, ExtensionProcess } from "./extension-process.js";
import { findPackageFile } from "./package-files.js";

export const EXTENSION_SCHEME = "lumen-extension";
const ORIGIN = `${EXTENSION_SCHEME}://package`;
const PACKAGE_PREFIX = "/package/";

/** Objects stop at the first limit. The second also covers buffers. */
const HEAP_LIMIT_MB = 256;
const PROCESS_LIMIT_MB = 640;
const MEASURE_MS = 500;
const IDLE_MEASURE_MS = 2_000;

const CONTENT_TYPES: Record<string, string> = {
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".json": "application/json",
  ".wasm": "application/wasm",
};
/**
 * `sandbox` gives the page an origin nothing else has, so it cannot store
 * anything outside Lumen's limits or read another extension.
 */
const PAGE_POLICY =
  "default-src 'none'; script-src 'self' 'unsafe-eval'; connect-src 'self' https: wss:; sandbox allow-scripts";
const PAGE = '<!doctype html><script type="module" src="/runtime.js"></script>';

export interface ExtensionSandboxOptions {
  /** The built script that runs in the page, and its preload. */
  pagePath: string;
  preloadPath: string;
  reportError(message: string): void;
}

/**
 * Runs each installed extension in a sandboxed Chromium process of its own. The
 * code has no Node.js, files or other programs, only what Lumen sends it and
 * the public internet.
 */
export class ExtensionSandbox {
  private readonly packages = new Map<string, PackageSession>();
  private readonly running = new Set<SandboxedProcess>();
  private readonly busy = new Set<SandboxedProcess>();
  private measuring: ReturnType<typeof setInterval> | undefined;
  private measureIntervalMs = 0;
  private cachedMetrics:
    { at: number; metrics: readonly ProcessMetric[] } | undefined;
  private runtime: Promise<Uint8Array<ArrayBuffer>> | undefined;
  private egressProxy: Promise<ExtensionEgressProxy> | undefined;
  private destroyed = false;

  private readonly options: ExtensionSandboxOptions;

  constructor(options: ExtensionSandboxOptions) {
    this.options = options;
    app.on("select-client-certificate", this.withholdCertificate);
  }

  private getEgressProxy(): Promise<ExtensionEgressProxy> {
    this.egressProxy ??= startExtensionEgressProxy();
    return this.egressProxy;
  }

  readonly start = (code: ExtensionCode): ExtensionProcess => {
    if (this.destroyed) throw new Error("Extension sandbox is destroyed");
    const { packagePath } = code;
    let owner = this.packages.get(packagePath);
    if (!owner) {
      owner = new PackageSession(
        packagePath,
        () => this.readRuntime(),
        () => this.getEgressProxy(),
      );
      this.packages.set(packagePath, owner);
    }
    owner.retain();
    const started = new SandboxedProcess(
      code,
      owner.session,
      this.options,
      (isBusy) => this.updateBusy(started, isBusy),
      () => started.checkMemoryWith(this.getMetrics()),
    );
    this.running.add(started);
    this.syncMeasureTimer();
    void started.ended.then(() => {
      this.running.delete(started);
      this.busy.delete(started);
      this.syncMeasureTimer();
      if (owner.release() === 0 && this.packages.get(packagePath) === owner) {
        this.packages.delete(packagePath);
        owner.dispose();
      }
    });
    return started;
  };

  private updateBusy(process: SandboxedProcess, isBusy: boolean): void {
    if (isBusy && this.running.has(process)) {
      this.busy.add(process);
    } else {
      this.busy.delete(process);
    }
    this.syncMeasureTimer();
  }

  private syncMeasureTimer(): void {
    const desired =
      this.running.size === 0
        ? 0
        : this.busy.size > 0
          ? MEASURE_MS
          : IDLE_MEASURE_MS;
    if (desired === this.measureIntervalMs) return;
    if (this.measuring) {
      clearInterval(this.measuring);
      this.measuring = undefined;
    }
    this.measureIntervalMs = desired;
    if (desired > 0) {
      this.measuring = setInterval(() => this.measureRunning(), desired);
      this.measuring.unref();
    }
  }

  private getMetrics(): readonly ProcessMetric[] {
    const now = performance.now();
    if (!this.cachedMetrics || now - this.cachedMetrics.at >= MEASURE_MS / 2) {
      this.cachedMetrics = { at: now, metrics: app.getAppMetrics() };
    }
    return this.cachedMetrics.metrics;
  }

  /** Samples running processes so busy or idle off-heap allocations hit the cap promptly. */
  private measureRunning(): void {
    const metrics = this.getMetrics();
    for (const process of this.running) process.checkMemoryWith(metrics);
  }

  private readRuntime(): Promise<Uint8Array<ArrayBuffer>> {
    this.runtime ??= readFile(this.options.pagePath);
    return this.runtime;
  }

  /** Electron otherwise picks one of the user's for any server that asks. */
  private readonly withholdCertificate = (
    event: Event,
    contents: WebContents | null,
    _url: string,
    _certificates: Certificate[],
    answer: (certificate?: Certificate) => void,
  ): void => {
    const isOwn = [...this.packages.values()].some(
      (owner) => owner.session === contents?.session,
    );
    if (!isOwn) return;
    event.preventDefault();
    answer();
  };

  destroy(): void {
    this.destroyed = true;
    app.off("select-client-certificate", this.withholdCertificate);
    if (this.measuring) {
      clearInterval(this.measuring);
      this.measuring = undefined;
      this.measureIntervalMs = 0;
    }
    this.busy.clear();
    for (const started of [...this.running]) started.end();
    this.running.clear();
    for (const owner of this.packages.values()) owner.dispose();
    this.packages.clear();
    const proxy = this.egressProxy;
    this.egressProxy = undefined;
    if (proxy) {
      void proxy.then((started) => started.close()).catch(() => undefined);
    }
  }
}

/**
 * The browser session of one package, so none can use the sign-ins or cache of
 * another. Reference-counted so uninstalled or stopped packages release hooks.
 */
class PackageSession {
  readonly session: Session;
  private readonly releaseNetwork: () => void;
  private refs = 0;
  private disposed = false;

  private readonly packagePath: string;
  private readonly readRuntime: () => Promise<Uint8Array<ArrayBuffer>>;

  constructor(
    packagePath: string,
    readRuntime: () => Promise<Uint8Array<ArrayBuffer>>,
    getEgressProxy: () => Promise<ExtensionEgressProxy>,
  ) {
    this.packagePath = packagePath;
    this.readRuntime = readRuntime;
    // Without "persist:" nothing of it reaches the disk.
    const created = session.fromPartition(`extension:${packagePath}`);
    created.protocol.handle(EXTENSION_SCHEME, (request) => this.serve(request));
    created.setPermissionRequestHandler((_contents, _name, answer) =>
      answer(false),
    );
    created.setPermissionCheckHandler(() => false);
    created.setDevicePermissionHandler(() => false);
    created.on("will-download", preventDefault);
    const proxyReady = getEgressProxy().then((proxy) =>
      created.setProxy({
        proxyRules: proxy.proxyRules,
        proxyBypassRules: "<-loopback>",
      }),
    );
    this.releaseNetwork = restrictNetwork(created, `${EXTENSION_SCHEME}:`, {
      proxyReady,
    });
    this.session = created;
  }

  retain(): void {
    this.refs += 1;
  }

  release(): number {
    this.refs = Math.max(0, this.refs - 1);
    return this.refs;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.releaseNetwork();
    this.session.off("will-download", preventDefault);
    this.session.protocol.unhandle(EXTENSION_SCHEME);
  }

  private async serve({ url, method }: Request): Promise<Response> {
    const { pathname } = new URL(url);
    if (method !== "GET") return new Response(null, { status: 404 });
    if (pathname === "/")
      return new Response(PAGE, {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Security-Policy": PAGE_POLICY,
        },
      });
    try {
      const body =
        pathname === "/runtime.js"
          ? await this.readRuntime()
          : await this.read(packageFileName(pathname));
      return new Response(body, {
        headers: {
          "Content-Type":
            CONTENT_TYPES[extname(pathname)] ?? "application/octet-stream",
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    } catch {
      return new Response(null, { status: 404 });
    }
  }

  private async read(name: string): Promise<Response["body"]> {
    const path = await findPackageFile(this.packagePath, name);
    return (await net.fetch(pathToFileURL(path).href)).body;
  }
}

function packageUrl({ packagePath, modulePath }: ExtensionCode): string {
  const segments = relative(packagePath, modulePath).split(sep);
  return `${ORIGIN}${PACKAGE_PREFIX}${segments.map(encodeURIComponent).join("/")}`;
}

function packageFileName(pathname: string): string {
  if (!pathname.startsWith(PACKAGE_PREFIX)) throw new Error("Not found");
  return decodeURIComponent(pathname.slice(PACKAGE_PREFIX.length));
}

class SandboxedProcess implements ExtensionProcess {
  readonly moduleUrl: string;
  readonly ended: Promise<Error | undefined>;
  private readonly view: WebContentsView;
  private readonly contents: WebContents;
  private readonly channel = new MessageChannelMain();
  private finish: (reason?: Error) => void = () => {};

  readonly setBusy: (busy: boolean) => void;
  readonly checkMemory: () => void;

  constructor(
    code: ExtensionCode,
    extensionSession: Session,
    { preloadPath, reportError }: ExtensionSandboxOptions,
    setBusy: (busy: boolean) => void,
    checkMemory: () => void,
  ) {
    this.setBusy = setBusy;
    this.checkMemory = checkMemory;
    this.moduleUrl = packageUrl(code);
    this.view = new WebContentsView({
      webPreferences: {
        session: extensionSession,
        preload: preloadPath,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        spellcheck: false,
        webgl: false,
        // Chromium reads this one from the command line of the new process.
        additionalArguments: [
          `--js-flags=--max-old-space-size=${HEAP_LIMIT_MB}`,
        ],
      },
    });
    const { webContents: contents } = this.view;
    this.contents = contents;
    this.ended = new Promise((resolve) => {
      this.finish = resolve;
    });
    void this.ended.then(() => this.release());

    contents.setAudioMuted(true);
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    contents.on("will-frame-navigate", preventDefault);
    // What the extension prints arrives over the port. These are Chromium's own.
    const mayReport = createRateLimit(100, 100);
    contents.on("console-message", ({ level, message }) => {
      if (level === "error" && mayReport())
        reportError(
          `${basename(code.packagePath)}: ${message.slice(0, 2_000)}`,
        );
    });
    contents.once("render-process-gone", (_event, { reason }) =>
      this.finish(
        reason === "oom"
          ? new Error("The extension ran out of memory.")
          : undefined,
      ),
    );
    contents.once("destroyed", () => this.finish());

    this.channel.port1.start();
    contents.loadURL(`${ORIGIN}/`).then(
      () => {
        if (!contents.isDestroyed())
          contents.postMessage(EXTENSION_CONNECT_CHANNEL, null, [
            this.channel.port2,
          ]);
      },
      (error: unknown) =>
        this.finish(error instanceof Error ? error : new Error(String(error))),
    );
  }

  send(text: string): void {
    this.channel.port1.postMessage(text);
  }

  receive(listener: (text: string) => void): void {
    this.channel.port1.on("message", ({ data }: { data: unknown }) => {
      if (typeof data === "string") listener(data);
    });
  }

  checkMemoryWith(metrics: readonly ProcessMetric[]): void {
    if (this.contents.isDestroyed()) return;
    const pid = this.contents.getOSProcessId();
    const memory = metrics.find((entry) => entry.pid === pid)?.memory;
    if (!memory) return;
    const usedKb = memory.privateBytes ?? memory.workingSetSize;
    if (usedKb > PROCESS_LIMIT_MB * 1024)
      this.finish(
        new Error("The extension used too much memory, so Lumen stopped it."),
      );
  }

  end(): void {
    this.finish();
  }

  private release(): void {
    this.channel.port1.close();
    if (this.contents.isDestroyed()) return;
    // Closing asks the page first, and one in an endless loop never answers.
    this.contents.forcefullyCrashRenderer();
    this.contents.close();
  }
}

function preventDefault(event: { preventDefault(): void }): void {
  event.preventDefault();
}
