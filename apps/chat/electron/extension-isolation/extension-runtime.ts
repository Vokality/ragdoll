import {
  serializeSlotState,
  type ExtensionContext,
  type ExtensionHostEnvironment,
  type ExtensionRuntimeContribution,
  type RagdollExtension,
  type SerializedSlotState,
  type SlotStateStore,
} from "@vokality/ragdoll-extensions";
import {
  wrapExtensionWithPackageManifest,
  type ExtensionModuleExports,
} from "@vokality/ragdoll-extensions/loader";
import { dispatchSlotAction } from "@vokality/ragdoll-extensions/slots";
import { createRateLimit } from "../rate-limit.js";
import { describeValue } from "./describe-value.js";
import { paceMessages } from "./flow-control.js";
import {
  extensionMethods,
  hostMethods,
  type ActivationRequest,
  type ContributionDescription,
  type LogLine,
} from "./protocol.js";
import { RpcPeer, type RpcMethod, type RpcPort } from "./rpc.js";
import { createRuntimeHost } from "./runtime-host.js";
import { UpdatePublisher } from "./update-publisher.js";

/** What a console prints, and the level Lumen logs it at. */
const CONSOLE_LEVELS = {
  debug: "debug",
  dir: "info",
  dirxml: "info",
  error: "error",
  group: "info",
  groupCollapsed: "info",
  info: "info",
  log: "info",
  table: "info",
  trace: "info",
  warn: "warn",
} as const;

/**
 * Runs one installed extension. It needs nothing beyond what a web page has.
 * Returns where to report what goes wrong outside any call.
 */
export function runExtension(port: RpcPort): (error: unknown) => void {
  const peer = new RpcPeer(paceMessages(port), reportError);
  const updates = new UpdatePublisher();
  // Lines over this are left out.
  const mayLog = createRateLimit(100, 100);

  let extension: RagdollExtension | undefined;
  let context: ExtensionContext | undefined;
  let host: ExtensionHostEnvironment | undefined;
  let contribution: ExtensionRuntimeContribution = {};
  const openViews = new Map<string, { store: SlotStateStore; stop(): void }>();
  const watchedChannels = new Set<string>();

  for (const [name, level] of Object.entries(CONSOLE_LEVELS))
    Reflect.set(console, name, (...values: unknown[]) =>
      logValues(level, values),
    );

  function log(line: LogLine): void {
    if (!mayLog()) return;
    // Nothing can be reported about a log that did not arrive.
    peer
      .call(hostMethods.log, { ...line, message: line.message.slice(0, 8_000) })
      .catch(() => {});
  }

  function logValues(level: LogLine["level"], values: unknown[]): void {
    log({ level, message: values.map(describeValue).join(" ") });
  }

  function reportError(error: unknown): void {
    logValues("error", [error]);
  }

  function tell<Params>(
    method: RpcMethod<Params, unknown>,
    params: Params,
  ): void {
    peer.call(method, params).catch(reportError);
  }

  /**
   * Answers after the app has received every change the work caused. Those that
   * introduce a panel use `peer.serve`, so that its changes follow the answer.
   */
  function serve<Params, Result>(
    method: RpcMethod<Params, Result>,
    handler: (params: Params, signal: AbortSignal) => Result | Promise<Result>,
  ): void {
    peer.serve(method, async (params, signal) => {
      try {
        return await handler(params, signal);
      } finally {
        updates.flush();
      }
    });
  }

  function readPanel(
    name: string,
    store: SlotStateStore,
  ): SerializedSlotState | null {
    try {
      return serializeSlotState(store.getState());
    } catch (error) {
      logValues("error", [`Could not read '${name}'.`, error]);
      return null;
    }
  }

  function find<T>(
    entries: readonly T[] | undefined,
    matches: (entry: T) => boolean,
    name: string,
  ): T {
    const entry = entries?.find(matches);
    if (!entry) throw new Error(`'${name}' is no longer available.`);
    return entry;
  }
  const findTool = (name: string) =>
    find(
      contribution.tools,
      (tool) => tool.definition.function.name === name,
      name,
    );
  const findSlot = (id: string) =>
    find(contribution.slots, (slot) => slot.id === id, id);
  const findChannel = (id: string) =>
    find(contribution.stateChannels, (channel) => channel.id === id, id);
  const findProvider = (id: string) =>
    find(contribution.references, (provider) => provider.id === id, id);

  async function activate(
    request: ActivationRequest,
  ): Promise<ContributionDescription> {
    context = request.context;
    // Before the code loads, so that no change is missed meanwhile.
    host = createRuntimeHost(peer, request.host, { log, reportError });
    const exports: ExtensionModuleExports =
      // eslint-disable-next-line react-doctor/no-dynamic-import-path -- Host-discovered extension entries are runtime modules, not application bundle chunks.
      await import(request.moduleUrl);
    if (typeof exports.createExtension !== "function")
      throw new Error("The package must export createExtension().");
    extension = wrapExtensionWithPackageManifest(
      exports.createExtension(request.config),
      request.manifest,
    );
    contribution = await extension.activate(host, request.context);

    for (const { id, state } of contribution.slots ?? [])
      state.subscribe(() =>
        updates.changed(`slot:${id}`, () =>
          tell(hostMethods.slotChanged, {
            slotId: id,
            state: readPanel(id, state),
          }),
        ),
      );
    return {
      tools: (contribution.tools ?? []).map((tool) => ({
        definition: tool.definition,
        activity: tool.activity,
        effect: tool.effect,
        validates: tool.validate !== undefined,
        confirms: tool.confirmation !== undefined,
      })),
      services: (contribution.services ?? []).map(({ name, description }) => ({
        name,
        description,
      })),
      stateChannels: (contribution.stateChannels ?? []).map(
        ({ id, description }) => ({ id, description }),
      ),
      slots: (contribution.slots ?? []).map((slot) => ({
        id: slot.id,
        label: slot.label,
        icon: slot.icon,
        priority: slot.priority,
        suggestion: slot.suggestion,
        state: readPanel(slot.id, slot.state),
      })),
      views: (contribution.views ?? []).map(({ id, label, icon }) => ({
        id,
        label,
        icon,
      })),
      references: (contribution.references ?? []).map(
        ({ id, label, icon }) => ({
          id,
          label,
          icon,
        }),
      ),
    };
  }

  peer.serve(extensionMethods.activate, activate);
  serve(extensionMethods.deactivate, async () => {
    try {
      await contribution.dispose?.();
    } finally {
      if (context) await extension?.deactivate?.(context);
    }
  });
  serve(extensionMethods.ping, () => undefined);

  serve(
    extensionMethods.validateTool,
    async ({ name, args }) =>
      (await findTool(name).validate?.(args)) ?? { valid: true },
  );
  serve(extensionMethods.confirmTool, async ({ name, args }) => {
    const { confirmation } = findTool(name);
    if (!confirmation) throw new Error(`'${name}' has no question.`);
    return confirmation(args);
  });
  serve(
    extensionMethods.runTool,
    async ({ callId, name, args, input, metadata }, signal) =>
      await findTool(name).handler(args, {
        extensionId: extension?.manifest.id ?? "",
        signal,
        input,
        metadata,
        reportProgress: (progress) =>
          updates.changed(`progress:${callId}`, () =>
            tell(hostMethods.toolProgress, { callId, progress }),
          ),
      }),
  );
  serve(extensionMethods.callService, async ({ name, payload, metadata }) => {
    const service = find(
      contribution.services,
      (candidate) => candidate.name === name,
      name,
    );
    if (!extension || !host) throw new Error("The extension has not started.");
    return service.handler(payload, {
      extensionId: extension.manifest.id,
      host,
      metadata,
    });
  });
  serve(extensionMethods.runSlotAction, ({ slotId, request }) =>
    dispatchSlotAction(findSlot(slotId).state.getState(), request),
  );

  peer.serve(extensionMethods.openView, async (request, signal) => {
    const { key, viewId, params } = request;
    const view = find(contribution.views, ({ id }) => id === viewId, viewId);
    const store = await view.open(params);
    // Nobody shows a view that took too long to open.
    if (!store || signal.aborted) return { open: false, state: null };
    openViews.set(key, {
      store,
      stop: store.subscribe(() =>
        updates.changed(`view:${key}`, () => {
          if (openViews.has(key))
            tell(hostMethods.viewChanged, {
              key,
              state: readPanel(viewId, store),
            });
        }),
      ),
    });
    return { open: true, state: readPanel(viewId, store) };
  });
  serve(extensionMethods.runViewAction, ({ key, request }) => {
    const view = openViews.get(key);
    if (!view) throw new Error("This is no longer available.");
    return dispatchSlotAction(view.store.getState(), request);
  });
  serve(extensionMethods.closeView, (key) => {
    openViews.get(key)?.stop();
    openViews.delete(key);
  });

  serve(
    extensionMethods.readChannel,
    async (id) => await findChannel(id).getState(),
  );
  serve(extensionMethods.watchChannel, (id) => {
    const channel = findChannel(id);
    if (watchedChannels.has(id)) return;
    watchedChannels.add(id);
    channel.subscribe((state) =>
      updates.changed(`channel:${id}`, () =>
        tell(hostMethods.channelChanged, {
          channelId: id,
          state,
        }),
      ),
    );
  });
  serve(
    extensionMethods.searchReferences,
    async ({ providerId, query }, signal) =>
      await findProvider(providerId).search(query, signal),
  );
  serve(
    extensionMethods.readReference,
    async ({ providerId, itemId }, signal) =>
      await findProvider(providerId).read(itemId, signal),
  );

  return reportError;
}
