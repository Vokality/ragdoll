import type {
  ExtensionContext,
  ExtensionHostEnvironment,
  ExtensionManifest,
  ExtensionReferenceProvider,
  ExtensionRuntimeContribution,
  ExtensionStateChannel,
  ExtensionTool,
  ExtensionView,
  JsonValue,
  RagdollExtension,
  SerializedSlotState,
  SlotState,
  SlotStateStore,
  ToolExecutionContext,
  ToolResult,
} from "@vokality/ragdoll-extensions";
import {
  hydrateSlotState,
  type SlotActionRequest,
} from "@vokality/ragdoll-extensions/slots";
import type { ServiceLogger } from "../services/service-logger.js";
import type {
  ExtensionCode,
  ExtensionProcess,
  StartExtensionProcess,
} from "./extension-process.js";
import { limitMessages } from "./flow-control.js";
import { bridgeHost, type HostBridge } from "./host-bridge.js";
import {
  extensionMethods,
  hostMethods,
  type ContributionDescription,
} from "./protocol.js";
import { createRateLimit } from "../rate-limit.js";
import { RpcPeer, type RpcCallOptions, type RpcMethod } from "./rpc.js";

export interface IsolatedExtensionOptions {
  startProcess: StartExtensionProcess;
  code: ExtensionCode;
  manifest: ExtensionManifest;
  config?: Record<string, unknown>;
  logger: ServiceLogger;
  /** A running extension ended without being asked to. */
  stopped(reason: Error): void;
  /** Aborts when Lumen quits. An extension that is still starting ends then. */
  quitting: AbortSignal;
  timing?: Partial<IsolationTiming>;
}

export interface IsolationTiming {
  /** Between checks that a process still answers. */
  idleCheckMs: number;
  /** The same while the app waits for one of its answers. */
  busyCheckMs: number;
  /** How long one check may take. Two missed checks end the process. */
  checkMs: number;
  /** For an extension to save its work before its process ends. */
  stopMs: number;
}

const DEFAULT_TIMING: IsolationTiming = {
  idleCheckMs: 30_000,
  busyCheckMs: 5_000,
  checkMs: 5_000,
  stopMs: 2_000,
};
/** The user waits for a reply. A state that is slow to arrive is left out. */
const STATE_MS = 1_000;
const QUESTION_MS = 3_000;
const ANSWER_MS = 10_000;
const ACTION_MS = 60_000;

/** An extension whose code runs in a process of its own. */
export function createIsolatedExtension(
  options: IsolatedExtensionOptions,
): RagdollExtension {
  let running: RunningExtension | undefined;
  return {
    manifest: options.manifest,
    activate(host, context) {
      options.quitting.throwIfAborted();
      running = new RunningExtension(options, host);
      return running.activate(context);
    },
    deactivate: () => running?.stop(),
  };
}

/** The newest panel an extension sent, with controls that act in its process. */
class RemotePanel implements SlotStateStore {
  private readonly listeners = new Set<(state: SlotState) => void>();
  private state: SlotState | null;

  constructor(
    initial: SerializedSlotState | null,
    private readonly send: (request: SlotActionRequest) => Promise<void>,
    private readonly unused?: () => void,
  ) {
    this.state = initial && hydrateSlotState(initial, send);
  }

  getState(): SlotState {
    if (!this.state) throw new Error("The extension could not show this card.");
    return this.state;
  }

  subscribe(listener: (state: SlotState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      if (this.listeners.delete(listener) && this.listeners.size === 0)
        this.unused?.();
    };
  }

  update(next: SerializedSlotState | null): void {
    this.state = next && hydrateSlotState(next, this.send);
    // Listeners read the panel themselves, so one that cannot be shown still counts.
    const state = this.state ?? HIDDEN;
    for (const listener of [...this.listeners]) listener(state);
  }
}
const HIDDEN: SlotState = {
  badge: null,
  visible: false,
  panel: { type: "list", title: "" },
};

/** One process, from start to end. */
class RunningExtension {
  private readonly process: ExtensionProcess;
  private readonly port: ReturnType<typeof limitMessages>;
  private readonly peer: RpcPeer;
  private readonly bridge: HostBridge;
  private readonly timing: IsolationTiming;
  private readonly slots = new Map<string, RemotePanel>();
  private readonly views = new Map<string, RemotePanel>();
  private readonly channels = new Map<string, Set<(state: unknown) => void>>();
  private readonly calls = new Map<
    string,
    ToolExecutionContext["reportProgress"]
  >();
  private phase: "starting" | "running" | "stopping" | "ended" = "starting";
  private failure: Error | undefined;
  private checkTimer: ReturnType<typeof setTimeout> | undefined;
  private waiting = 0;
  private heardAt = Number.NEGATIVE_INFINITY;
  private lastKey = 0;

  constructor(
    private readonly options: IsolatedExtensionOptions,
    host: ExtensionHostEnvironment,
  ) {
    const { logger, manifest, quitting } = options;
    this.timing = { ...DEFAULT_TIMING, ...options.timing };
    this.process = options.startProcess(options.code);
    const quit = () => {
      if (this.phase === "starting") this.kill("was still starting");
    };
    quitting.addEventListener("abort", quit, { once: true });
    void this.process.ended.then((reason) => {
      quitting.removeEventListener("abort", quit);
      this.end(reason);
    });

    this.port = limitMessages({
      send: (text) => this.process.send(text),
      receive: (listener) =>
        this.process.receive((text) => {
          this.heardAt = performance.now();
          listener(text);
        }),
    });
    // A wrong number in a progress report can repeat thirty times a second.
    const mayWarn = createRateLimit(10, 10_000);
    this.peer = new RpcPeer(this.port, (error) => {
      if (mayWarn())
        logger.warn(`[${manifest.id}]`, "Unreadable message", error);
    });
    this.bridge = bridgeHost(this.peer, manifest.id, host, logger);
    this.peer.serve(hostMethods.slotChanged, ({ slotId, state }) =>
      this.slots.get(slotId)?.update(state),
    );
    this.peer.serve(hostMethods.viewChanged, ({ key, state }) =>
      this.views.get(key)?.update(state),
    );
    this.peer.serve(hostMethods.channelChanged, ({ channelId, state }) => {
      for (const listener of [...(this.channels.get(channelId) ?? [])])
        listener(state);
    });
    this.peer.serve(hostMethods.toolProgress, ({ callId, progress }) =>
      this.calls.get(callId)?.(progress),
    );
  }

  async activate(
    context: ExtensionContext,
  ): Promise<ExtensionRuntimeContribution> {
    const { manifest, config } = this.options;
    const description = await this.ask(extensionMethods.activate, {
      moduleUrl: this.process.moduleUrl,
      manifest,
      config,
      context,
      host: this.bridge.description,
    });
    if (this.phase === "starting") this.phase = "running";
    return this.contribution(description);
  }

  /** Always succeeds. An extension that will not finish is ended anyway. */
  async stop(): Promise<void> {
    if (this.phase === "ended") return;
    this.phase = "stopping";
    try {
      await this.peer.call(extensionMethods.deactivate, undefined, {
        timeoutMs: this.timing.stopMs,
      });
    } catch (error) {
      this.options.logger.warn(
        `[${this.options.manifest.id}]`,
        "Did not stop cleanly",
        error,
      );
    }
    this.process.end();
    await this.process.ended;
  }

  private contribution({
    tools,
    services,
    stateChannels,
    slots,
    views,
    references,
  }: ContributionDescription): ExtensionRuntimeContribution {
    return {
      tools: tools.map((tool) => this.tool(tool)),
      services: services.map(({ name, description }) => ({
        name,
        description,
        handler: (payload, { metadata }) =>
          this.ask(
            extensionMethods.callService,
            { name, payload, metadata },
            { timeoutMs: ACTION_MS },
          ),
      })),
      stateChannels: stateChannels.map((channel) => this.channel(channel)),
      slots: slots.map(({ state, ...slot }) => {
        const panel = new RemotePanel(state, (request) =>
          this.ask(
            extensionMethods.runSlotAction,
            { slotId: slot.id, request },
            { timeoutMs: ACTION_MS },
          ),
        );
        this.slots.set(slot.id, panel);
        return { ...slot, state: panel };
      }),
      views: views.map((view) => this.view(view)),
      references: references.map((provider) => this.references(provider)),
    };
  }

  private tool({
    validates,
    confirms,
    ...tool
  }: ContributionDescription["tools"][number]): ExtensionTool {
    const { name } = tool.definition.function;
    return {
      ...tool,
      ...(validates
        ? {
            validate: (args) =>
              this.ask(
                extensionMethods.validateTool,
                { name, args },
                { timeoutMs: ANSWER_MS },
              ),
          }
        : {}),
      ...(confirms
        ? {
            confirmation: (args) =>
              this.ask(
                extensionMethods.confirmTool,
                { name, args },
                { timeoutMs: QUESTION_MS },
              ),
          }
        : {}),
      handler: (args, context) => this.runTool(name, args, context),
    };
  }

  /** The registry decides how long a tool may run, and aborts it. */
  private async runTool(
    name: string,
    args: Record<string, unknown>,
    { signal, reportProgress, input, metadata }: ToolExecutionContext,
  ): Promise<ToolResult> {
    const callId = this.nextKey();
    this.calls.set(callId, reportProgress);
    try {
      return await this.ask(
        extensionMethods.runTool,
        { callId, name, args, input, metadata },
        { signal },
      );
    } finally {
      this.calls.delete(callId);
    }
  }

  private channel({
    id,
    description,
  }: ContributionDescription["stateChannels"][number]): ExtensionStateChannel {
    const listeners = new Set<(state: unknown) => void>();
    this.channels.set(id, listeners);
    return {
      id,
      description,
      getState: () =>
        this.ask(extensionMethods.readChannel, id, { timeoutMs: STATE_MS }),
      subscribe: (listener) => {
        listeners.add(listener);
        this.ask(extensionMethods.watchChannel, id).catch((error: unknown) =>
          this.options.logger.warn(
            `[${this.options.manifest.id}]`,
            `Could not follow '${id}'`,
            error,
          ),
        );
        return () => {
          listeners.delete(listener);
        };
      },
    };
  }

  private view(view: ContributionDescription["views"][number]): ExtensionView {
    return {
      ...view,
      open: async (params: JsonValue) => {
        const key = this.nextKey();
        const { open, state } = await this.ask(
          extensionMethods.openView,
          { key, viewId: view.id, params },
          { timeoutMs: ANSWER_MS },
        );
        if (!open) return null;
        const panel = new RemotePanel(
          state,
          (request) =>
            this.ask(
              extensionMethods.runViewAction,
              { key, request },
              { timeoutMs: ACTION_MS },
            ),
          () => {
            this.views.delete(key);
            // An extension that has ended has nothing left to close.
            this.ask(extensionMethods.closeView, key).catch(() => {});
          },
        );
        this.views.set(key, panel);
        return panel;
      },
    };
  }

  private references(
    provider: ContributionDescription["references"][number],
  ): ExtensionReferenceProvider {
    return {
      ...provider,
      search: (query, signal) =>
        this.ask(
          extensionMethods.searchReferences,
          { providerId: provider.id, query },
          { signal, timeoutMs: ANSWER_MS },
        ),
      read: (itemId, signal) =>
        this.ask(
          extensionMethods.readReference,
          { providerId: provider.id, itemId },
          { signal, timeoutMs: ANSWER_MS },
        ),
    };
  }

  private async ask<Params, Result>(
    method: RpcMethod<Params, Result>,
    params: Params,
    options?: RpcCallOptions,
  ): Promise<Result> {
    this.waiting += 1;
    if (this.waiting === 1) this.checkIn(this.timing.busyCheckMs);
    try {
      return await this.peer.call(method, params, options);
    } finally {
      this.waiting -= 1;
    }
  }

  private nextKey(): string {
    return String((this.lastKey += 1));
  }

  private checkIn(delayMs: number): void {
    clearTimeout(this.checkTimer);
    if (this.phase === "stopping" || this.phase === "ended") return;
    this.checkTimer = setTimeout(() => void this.check(), delayMs);
    this.checkTimer.unref();
  }

  /** An endless loop never answers. After sleep one late answer is normal. */
  private async check(): Promise<void> {
    for (const lastChance of [false, true]) {
      const askedAt = performance.now();
      try {
        // eslint-disable-next-line react-doctor/async-await-in-loop -- The second check only happens when the first goes unanswered.
        await this.peer.call(extensionMethods.ping, undefined, {
          timeoutMs: this.timing.checkMs,
        });
        break;
      } catch {
        if (this.phase === "stopping" || this.phase === "ended") return;
        // The answer waits behind everything else a busy extension sends.
        if (this.heardAt > askedAt) break;
        if (lastChance) {
          this.kill("stopped responding");
          return;
        }
      }
    }
    this.checkIn(
      this.waiting > 0 ? this.timing.busyCheckMs : this.timing.idleCheckMs,
    );
  }

  private kill(reason: string): void {
    if (this.phase === "ended") return;
    this.failure ??= new Error(
      `${this.options.manifest.name} ${reason}, so Lumen stopped it.`,
    );
    this.process.end();
  }

  private end(cause: Error | undefined): void {
    if (this.phase === "ended") return;
    const wasRunning = this.phase === "running";
    this.phase = "ended";
    clearTimeout(this.checkTimer);
    const reason =
      this.failure ??
      cause ??
      new Error(`${this.options.manifest.name} stopped unexpectedly.`);
    this.port.close();
    this.peer.close(reason);
    this.bridge.close();
    if (wasRunning) this.options.stopped(reason);
  }
}
