/**
 * Extension Manager - Orchestrates package discovery, registry lifecycle, and
 * extension slot/tool coordination in the Electron main process.
 */

import type {
  AgentToolCallOptions,
  AgentToolOutcome,
} from "../domain/tool-outcome.js";
import type {
  ExtensionInfo,
  SlotChangeEvent,
  SlotInfo,
  SlotTarget,
} from "../../shared/extensions.js";
import { isFirstPartyId } from "../../shared/first-party.js";
import type { OperationResult } from "../../shared/operation.js";
import type { StartExtensionProcess } from "../extension-isolation/extension-process.js";
import {
  createIsolatedExtension,
  type IsolationTiming,
} from "../extension-isolation/isolated-extension.js";
import {
  dispatchSlotAction,
  type SlotActionRequest,
  type SlotStateStore,
} from "@vokality/ragdoll-extensions/slots";
import {
  createOperationQueue,
  createRegistry,
  serializeSlotState,
  type ConfigSchema,
  type ConfigValues,
  type ExtensionManifest,
  type ExtensionRegistry,
  type HostSignals,
  type HostTimersCapability,
  type JsonValue,
  type NotificationRequest,
  type RagdollExtension,
  type RegistryCapabilityEvent,
  type SerializedSlotState,
  type ToolDefinition,
} from "@vokality/ragdoll-extensions";
import {
  capabilityMismatch,
  createLoader,
  wrapExtensionWithPackageManifest,
  type ExtensionLoader,
  type ExtensionLoaderConfig,
  type ExtensionPackageDescriptor,
  type LoadResult,
} from "@vokality/ragdoll-extensions/loader";
import type { ExtensionConversationEventPublisher } from "./conversation-event-service.js";
import { ExtensionHostServices } from "./extension-host-services.js";
import type { ExtensionMessageBus } from "./extension-message-bus.js";
import { ExtensionRecoveryState } from "./extension-recovery-state.js";
import { executeExtensionTool } from "./extension-tool-executor.js";
import type { OAuthRedirectService } from "./oauth-loopback-service.js";
import type { ServiceLogger } from "./service-logger.js";
import type { ExtensionHostDataStore } from "../infrastructure/extension-host-data-repository.js";
import type { ExtensionStorage } from "../infrastructure/extension-storage.js";

export interface ExtensionManagerConfig {
  events: ExtensionManagerEventSink;
  /** `slotId` is the card to open when the user selects the notification. */
  onNotification?: (
    notification: NotificationRequest,
    slotId: string | null,
  ) => void;
  packageRoots: ExtensionLoaderConfig["packageRoots"];
  disabledExtensions: readonly string[];
  /** Runs the code of one installed package, apart from the app. */
  startProcess: StartExtensionProcess;
  isolationTiming?: Partial<IsolationTiming>;
  /** Function to open URLs in system browser (for OAuth) */
  openExternal: (url: string) => Promise<void>;
  oauthRedirects: OAuthRedirectService;
  hostData: ExtensionHostDataStore;
  builtInExtensions: readonly BuiltInExtensionDefinition[];
  retiredExtensionIds: ReadonlySet<string>;
  verifyFirstParty?: (id: string, version: string) => Promise<boolean>;
  fileSystem: ExtensionLoaderConfig["fileSystem"];
  storage: ExtensionStorage;
  messageBus: ExtensionMessageBus;
  conversationEvents: ExtensionConversationEventPublisher;
  logger: ServiceLogger;
  signals?: HostSignals;
  timers: HostTimersCapability;
  request: typeof fetch;
  now(): number;
}

export interface ExtensionManagerEventSink {
  slotStateChanged(event: SlotChangeEvent): void;
  slotsChanged(): void;
  /** An extension's views became available or went away. */
  viewsChanged(extensionId: string): void;
  /** An extension could not be kept running and waits for a retry. */
  stoppedExtensionChanged(name: string | null): void;
  oauthConnected(extensionId: string): void;
  oauthFailed(extensionId: string, error: string): void;
}

export interface BuiltInExtensionDefinition {
  descriptor: ExtensionPackageDescriptor;
  createExtension: () => RagdollExtension;
}

/** Lumen's own tools. An extension cannot use one of these names. */
const RESERVED_TOOL_PREFIX = "lumen_";

export class ExtensionManager {
  private readonly registry: ExtensionRegistry;
  private readonly loader: ExtensionLoader;
  private readonly config: ExtensionManagerConfig;
  private readonly hostServices: ExtensionHostServices;
  private readonly recovery: ExtensionRecoveryState;
  private readonly lifecycleQueue = createOperationQueue();
  private readonly quitting = new AbortController();
  private readonly slotStateUnsubscribers = new Map<string, () => void>();
  private readonly packageInfoCache = new Map<
    string,
    ExtensionPackageDescriptor
  >();
  private registryUnsubscribers: Array<() => void> = [];
  private loadedExtensions: ExtensionInfo[] = [];
  private disabledExtensions: Set<string>;
  private initialized = false;
  private destruction: Promise<void> | null = null;
  /** Lifecycle work runs one at a time, so one flag covers every restart. */
  private recovering = false;

  constructor(config: ExtensionManagerConfig) {
    this.config = config;
    this.disabledExtensions = new Set(
      config.disabledExtensions.filter(
        (id) => !config.retiredExtensionIds.has(id),
      ),
    );
    this.registry = createRegistry({
      now: config.now,
      onListenerError: (error) =>
        config.logger.error("Extension registry listener failed", {
          error: error instanceof Error ? error.message : String(error),
        }),
      isReservedToolName: (name) => name.startsWith(RESERVED_TOOL_PREFIX),
    });
    this.hostServices = new ExtensionHostServices({
      onNotification: config.onNotification,
      getExtensionSlots: (extensionId) =>
        this.registry.getContributionMetadata(extensionId)?.slots ?? [],
      openExternal: config.openExternal,
      oauthRedirects: config.oauthRedirects,
      hostData: config.hostData,
      oauthEvents: config.events,
      storage: config.storage,
      messageBus: config.messageBus,
      conversationEvents: config.conversationEvents,
      logger: config.logger,
      signals: config.signals,
      timers: config.timers,
      request: config.request,
      now: config.now,
    });
    this.recovery = new ExtensionRecoveryState((name) =>
      config.events.stoppedExtensionChanged(name),
    );

    this.loader = createLoader(this.registry, {
      packageRoots: config.packageRoots,
      continueOnError: true,
      fileSystem: config.fileSystem,
      importModule: async (modulePath, manifest, packagePath) => ({
        createExtension: (values?: Record<string, unknown>) =>
          createIsolatedExtension({
            startProcess: config.startProcess,
            code: { packagePath, modulePath },
            manifest,
            config: values,
            logger: config.logger,
            timing: config.isolationTiming,
            stopped: (reason) => this.recoverPackage(manifest.id, reason),
            quitting: this.quitting.signal,
          }),
      }),
      onInvalidPackage: (path, error) => this.reportPackageFailure(path, error),
      getHostEnvironment: (manifest) =>
        this.hostServices.createEnvironment(
          manifest,
          this.packageInfoCache.get(manifest.id),
        ),
    });

    this.registryUnsubscribers.push(
      this.registry.on("capability:registered", (event) => {
        this.subscribeToCapability(event as RegistryCapabilityEvent);
      }),
      this.registry.on("capability:removed", (event) => {
        this.unsubscribeFromCapability(event as RegistryCapabilityEvent);
      }),
    );
  }

  // ===========================================================================
  // Lifecycle Queue & Recovery Entry Points
  // ===========================================================================

  initialize(): Promise<void> {
    return this.enqueueLifecycle(() => this.initializeRuntime());
  }

  retryExtension(id: string): Promise<void> {
    return this.enqueueLifecycle(async () => {
      const info = this.packageInfoCache.get(id);
      if (
        !info ||
        !this.recovery.hasFailure(id) ||
        this.isExtensionDisabled(id)
      ) {
        throw new Error("This feature is not awaiting recovery.");
      }
      const result = await this.loadPackageRuntime(info.packageName);
      if (!result.success) {
        this.reportPackageFailure(info.packageName, result.error);
        throw new Error("Still unavailable. Your saved data has been kept.");
      }
    });
  }

  async setConfigValues(
    extensionId: string,
    values: ConfigValues,
  ): Promise<void> {
    const changes = { ...values };
    await this.enqueueLifecycle(() =>
      this.setConfigValuesRuntime(extensionId, changes),
    );
  }

  setDisabledExtensions(extensionIds: string[]): Promise<void> {
    const ids = [...extensionIds];
    return this.enqueueLifecycle(() => this.setDisabledExtensionsRuntime(ids));
  }

  discoverAndLoadPackages(): Promise<LoadResult[]> {
    return this.enqueueLifecycle(() => this.discoverAndLoadPackagesRuntime());
  }

  async loadPackage(
    packageName: string,
    config?: Record<string, unknown>,
  ): Promise<LoadResult> {
    const values = structuredClone(config);
    return this.enqueueLifecycle(() =>
      this.loadPackageRuntime(packageName, values),
    );
  }

  unloadPackage(packageName: string): Promise<boolean> {
    return this.enqueueLifecycle(() => this.unloadPackageRuntime(packageName));
  }

  /**
   * Drop everything cached for an unloaded user package so its next load reads
   * the files now on disk. Used after an update or uninstall replaces them.
   */
  forgetPackage(packageName: string): Promise<void> {
    return this.enqueueLifecycle(async () => {
      if (this.loadedExtensions.some((ext) => ext.packageName === packageName))
        throw new Error(`Package '${packageName}' is still loaded`);
      const info = this.getCachedPackageInfo(packageName);
      if (info) this.evictPackage(info.extensionId);
      this.loader.forgetPackage(packageName);
    });
  }

  async reloadPackage(
    packageName: string,
    config?: Record<string, unknown>,
  ): Promise<LoadResult> {
    const values = structuredClone(config);
    return this.enqueueLifecycle(async () => {
      await this.unloadPackageRuntime(packageName);
      return this.loadPackageRuntime(packageName, values);
    });
  }

  destroy(): Promise<void> {
    if (!this.destruction) {
      this.destruction = this.enqueueLifecycle(() => this.destroyRuntime());
      this.quitting.abort();
    }
    return this.destruction;
  }

  /** The name of an extension that is off because it kept stopping, if any. */
  getStoppedExtension(): string | null {
    return this.recovery.getStoppedExtension((id) =>
      this.enabledExtensionName(id),
    );
  }

  private enqueueLifecycle<T>(operation: () => Promise<T>): Promise<T> {
    if (this.destruction)
      return Promise.reject(new Error("Extension manager is shutting down"));
    return this.lifecycleQueue.enqueue(async () => {
      try {
        return await operation();
      } finally {
        if (!this.destruction) {
          this.recovery.reportIfChanged((id) => this.enabledExtensionName(id));
        }
      }
    });
  }

  private enabledExtensionName(extensionId: string): string | null {
    const info = this.packageInfoCache.get(extensionId);
    if (!info || this.isExtensionDisabled(extensionId)) return null;
    return info.name;
  }

  // ===========================================================================
  // OAuth & Config Facade
  // ===========================================================================

  getOAuthState(extensionId: string) {
    return this.hostServices.getOAuthState(extensionId);
  }

  startOAuthFlow(extensionId: string): Promise<string> {
    return this.hostServices.startOAuthFlow(extensionId);
  }

  disconnectOAuth(extensionId: string): Promise<void> {
    return this.hostServices.disconnectOAuth(extensionId);
  }

  getConfigStatus(extensionId: string) {
    return this.hostServices.getConfigStatus(extensionId);
  }

  getConfigSchema(extensionId: string): ConfigSchema | null {
    return this.hostServices.getConfigSchema(extensionId);
  }

  private async setConfigValuesRuntime(
    extensionId: string,
    values: ConfigValues,
  ): Promise<void> {
    const descriptor = this.packageInfoCache.get(extensionId);
    const { configured } = await this.hostServices.applyConfigValues(
      extensionId,
      descriptor,
      values,
    );
    if (!descriptor) return;

    const loaded = this.isLoaded(extensionId);
    if (!configured && loaded) {
      await this.unloadPackageRuntime(descriptor.packageName);
    } else if (
      configured &&
      !loaded &&
      !this.isExtensionDisabled(extensionId)
    ) {
      const result = await this.loadPackageRuntime(descriptor.packageName);
      if (!result.success) {
        throw new Error(
          result.error ?? `Failed to activate extension '${extensionId}'`,
        );
      }
    }
  }

  // ===========================================================================
  // Initialization & Package Discovery
  // ===========================================================================

  private async initializeRuntime(): Promise<void> {
    if (this.initialized) return;

    for (const definition of this.config.builtInExtensions) {
      this.cachePackageDescriptor(definition.descriptor);
    }

    const packages = await this.loader.discoverPackages();
    const packageInfos = await Promise.all(
      packages.map((packageName) => this.loader.getPackageInfo(packageName)),
    );
    for (const info of packageInfos) {
      if (!info) continue;
      try {
        this.cachePackageDescriptor(info);
      } catch (error) {
        this.reportPackageFailure(info.packageName, error);
      }
    }

    for (const descriptor of [...this.packageInfoCache.values()]) {
      try {
        // eslint-disable-next-line react-doctor/async-await-in-loop -- Initialization can refresh and persist OAuth tokens; finish each lifecycle before advancing to the next.
        await this.initializePackageInfo(descriptor);
      } catch (error) {
        if (this.isBuiltIn(descriptor.packageName))
          this.recovery.recordStartFailure(descriptor.extensionId);
        else this.evictPackage(descriptor.extensionId);
        this.reportPackageFailure(descriptor.packageName, error);
      }
    }

    for (const definition of this.config.builtInExtensions) {
      const { descriptor } = definition;
      if (
        this.recovery.hasFailure(descriptor.extensionId) ||
        this.isExtensionDisabled(descriptor.extensionId) ||
        !this.hostServices.isConfigured(descriptor)
      ) {
        continue;
      }
      // eslint-disable-next-line react-doctor/async-await-in-loop -- Registration order determines slot order.
      const result = await this.loadBuiltInExtension(definition);
      if (!result.success) {
        this.recovery.recordStartFailure(descriptor.extensionId);
        this.reportPackageFailure(descriptor.packageName, result.error);
      }
    }

    await this.discoverAndLoadPackagesRuntime();
    this.initialized = true;
  }

  private async loadBuiltInExtension(
    definition: BuiltInExtensionDefinition,
  ): Promise<LoadResult> {
    const { descriptor } = definition;
    if (this.isLoaded(descriptor.extensionId)) {
      return {
        packageName: descriptor.packageName,
        extensionId: descriptor.extensionId,
        success: true,
        packageInfo: descriptor,
      };
    }

    try {
      const runtimeExtension = definition.createExtension();
      validateBuiltInIdentity(descriptor, runtimeExtension.manifest);
      const extension = wrapExtensionWithPackageManifest(runtimeExtension, {
        id: descriptor.extensionId,
        name: descriptor.name,
        version: descriptor.version,
        description:
          descriptor.description ?? runtimeExtension.manifest.description,
        requiredCapabilities: descriptor.requiredCapabilities,
        optionalCapabilities: descriptor.optionalCapabilities,
      });

      await this.registry.register(extension, {
        host: this.hostServices.createEnvironment(
          extension.manifest,
          descriptor,
          true,
        ),
      });
      const actual = this.registry.getContributionMetadata(
        extension.manifest.id,
      );
      if (!actual) {
        throw new Error(
          `Built-in extension '${extension.manifest.id}' was not registered`,
        );
      }
      const mismatch = capabilityMismatch(descriptor.capabilities, actual);
      if (mismatch) {
        await this.registry.unregister(extension.manifest.id);
        throw new Error(
          `Built-in extension '${extension.manifest.id}' does not match its declared capabilities (${mismatch})`,
        );
      }

      this.recordLoadedExtension(descriptor.packageName, descriptor);
      return {
        packageName: descriptor.packageName,
        extensionId: descriptor.extensionId,
        success: true,
        packageInfo: descriptor,
      };
    } catch (error) {
      this.hostServices.releaseRuntime(descriptor.extensionId);
      if (this.registry.has(descriptor.extensionId)) {
        await this.registry.unregister(descriptor.extensionId);
      }
      return {
        packageName: descriptor.packageName,
        extensionId: descriptor.extensionId,
        success: false,
        error: error instanceof Error ? error.message : String(error),
        packageInfo: descriptor,
      };
    }
  }

  private async discoverAndLoadPackagesRuntime(): Promise<LoadResult[]> {
    const packages = await this.loader.discoverPackages();
    const results: LoadResult[] = [];
    const ready: string[] = [];

    for (const packageName of packages) {
      let info: ExtensionPackageDescriptor | undefined;
      try {
        info =
          this.getCachedPackageInfo(packageName) ??
          // eslint-disable-next-line react-doctor/async-await-in-loop -- Initialization can refresh and persist OAuth tokens; finish each package before the next.
          (await this.loader.getPackageInfo(packageName)) ??
          undefined;
        if (!info) {
          throw new Error(
            `Package metadata is unavailable for '${packageName}'`,
          );
        }
        this.cachePackageDescriptor(info);
        await this.initializePackageInfo(info);
      } catch (error) {
        // One broken package fails alone; the rest still load.
        if (info && this.packageInfoCache.get(info.extensionId) === info)
          this.evictPackage(info.extensionId);
        this.reportPackageFailure(packageName, error);
        results.push({
          packageName,
          extensionId: info?.extensionId ?? "",
          success: false,
          error: error instanceof Error ? error.message : String(error),
        });
        continue;
      }

      if (this.isExtensionDisabled(info.extensionId)) continue;
      if (!this.hostServices.isConfigured(info)) {
        this.config.logger.info(
          `Skipping extension '${info.extensionId}': not configured`,
        );
        continue;
      }
      ready.push(packageName);
    }

    if (this.quitting.signal.aborted) return results;
    // Together, so that a slow one does not hold up the others.
    const loaded = await Promise.all(
      ready.map((packageName) => this.loadPackageRuntime(packageName)),
    );
    for (const { packageName, success, error } of loaded)
      if (!success) this.reportPackageFailure(packageName, error);
    return [...results, ...loaded];
  }

  // ===========================================================================
  // State Subscriptions
  // ===========================================================================

  private subscribeToCapability(event: RegistryCapabilityEvent): void {
    if (event.capabilityType === "slot") {
      if (this.slotStateUnsubscribers.has(event.capabilityId)) return;
      const entry = this.registry.getSlot(event.capabilityId);
      if (!entry) return;
      const unsubscribe = entry.slot.state.subscribe(() => {
        const { extensionId, instanceId, slot } = entry;
        const state = this.getSlotState({ slotId: slot.id, instanceId });
        this.config.events.slotStateChanged({
          extensionId,
          instanceId,
          slotId: slot.id,
          state,
        });
      });
      this.slotStateUnsubscribers.set(event.capabilityId, unsubscribe);
      this.slotsChanged();
    }
    if (event.capabilityType === "view")
      this.config.events.viewsChanged(event.extensionId);
  }

  private unsubscribeFromCapability(event: RegistryCapabilityEvent): void {
    if (event.capabilityType === "slot") {
      this.slotStateUnsubscribers.get(event.capabilityId)?.();
      this.slotStateUnsubscribers.delete(event.capabilityId);
      this.slotsChanged();
    }
    if (event.capabilityType === "view")
      this.config.events.viewsChanged(event.extensionId);
  }

  private slotsChanged(): void {
    if (!this.recovering) this.config.events.slotsChanged();
  }

  // ===========================================================================
  // Tools, References, Views & State Channels
  // ===========================================================================

  getTools(): ToolDefinition[] {
    return [...this.packageInfoCache.keys()].flatMap((extensionId) =>
      this.registry.getToolsByExtension(extensionId),
    );
  }

  getToolActivity(name: string) {
    return this.registry.getToolActivity(name);
  }

  getToolsForExtension(extensionId: string): ToolDefinition[] {
    return this.registry.getToolsByExtension(extensionId);
  }

  getAllowedFunctions(): Set<string> {
    return new Set(this.registry.getAllTools().map((t) => t.function.name));
  }

  hasTool(toolName: string): boolean {
    return this.registry.hasTool(toolName);
  }

  validateTool(toolName: string, args: Record<string, unknown>) {
    return this.registry.validateTool(toolName, args);
  }

  executeTool(
    toolName: string,
    args: Record<string, unknown>,
    options: AgentToolCallOptions = {},
  ): Promise<AgentToolOutcome> {
    return executeExtensionTool(
      {
        registry: this.registry,
        isAlwaysAllowed: (extensionId) => this.isAlwaysAllowed(extensionId),
        logger: this.config.logger,
      },
      toolName,
      args,
      options,
    );
  }

  getReferenceProviders() {
    return this.registry.getReferenceProviders();
  }

  /** Rebuild a conversation view, or null when nothing can provide it now. */
  async openView(
    extensionId: string,
    viewId: string,
    params: JsonValue,
  ): Promise<SlotStateStore | null> {
    try {
      const view = this.registry.getView(extensionId, viewId)?.view;
      return (await view?.open(params)) ?? null;
    } catch (error) {
      this.config.logger.error(
        `[${extensionId}]`,
        `Could not open view '${viewId}'`,
        error,
      );
      return null;
    }
  }

  onToolsChanged(callback: () => void): () => void {
    return this.registry.onToolsChanged(() => callback());
  }

  getStateChannels() {
    return this.registry.getStateChannels().map(({ extensionId, channel }) => ({
      extensionId,
      channelId: channel.id,
      description: channel.description,
      getState: () => channel.getState(),
    }));
  }

  // ===========================================================================
  // Extension Catalog & Enablement
  // ===========================================================================

  getAvailableExtensions(): readonly ExtensionInfo[] {
    return this.loadedExtensions;
  }

  /**
   * Get all discovered extensions, including those not yet loaded/configured.
   */
  getDiscoveredExtensions(): ExtensionInfo[] {
    const discovered: ExtensionInfo[] = [];
    for (const [extensionId, info] of this.packageInfoCache) {
      if (!this.isLoaded(extensionId)) {
        discovered.push(
          toExtensionInfo(info.packageName, info, this.recovery.hasFailure(extensionId)),
        );
      }
    }
    return [...this.loadedExtensions, ...discovered];
  }

  getDisabledExtensions(): string[] {
    return [...this.disabledExtensions];
  }

  private async setDisabledExtensionsRuntime(
    extensionIds: string[],
  ): Promise<void> {
    const extensions = this.getDiscoveredExtensions();
    // Ids of extensions that were since uninstalled linger in saved lists.
    // Rejecting them would make every later toggle fail.
    const next = new Set(
      extensionIds.filter((extensionId) =>
        extensions.some(({ id }) => id === extensionId),
      ),
    );
    for (const extensionId of next) {
      const extension = extensions.find(({ id }) => id === extensionId);
      if (extension && !extension.canDisable) {
        throw new Error(`Extension '${extensionId}' is required`);
      }
    }

    const toDisable = extensions.filter(
      ({ id }) => next.has(id) && !this.disabledExtensions.has(id),
    );
    const toEnable = extensions.filter(
      ({ id }) => !next.has(id) && this.disabledExtensions.has(id),
    );

    const unloaded: ExtensionInfo[] = [];
    const loaded: ExtensionInfo[] = [];
    try {
      for (const extension of toDisable) {
        const wasLoaded = this.isLoaded(extension.id);
        if (
          wasLoaded &&
          // eslint-disable-next-line react-doctor/async-await-in-loop -- Record successful teardown in order so a later failure can roll it back in reverse.
          !(await this.unloadPackageRuntime(extension.packageName))
        ) {
          throw new Error(`Failed to disable extension '${extension.id}'`);
        }
        if (wasLoaded) unloaded.push(extension);
      }
      for (const extension of toEnable) {
        const descriptor = this.packageInfoCache.get(extension.id);
        if (!descriptor) {
          throw new Error(
            `Package metadata is unavailable for '${extension.id}'`,
          );
        }
        if (!this.hostServices.isConfigured(descriptor)) continue;

        // eslint-disable-next-line react-doctor/async-await-in-loop -- Enabling mutates the shared registry and must stop before the next activation on failure.
        const result = await this.loadPackageRuntime(extension.packageName);
        if (!result.success) {
          throw new Error(
            result.error ?? `Failed to enable extension '${extension.id}'`,
          );
        }
        loaded.push(extension);
      }
    } catch (error) {
      await this.rollbackDisabledChanges(loaded, unloaded, error);
    }
    this.disabledExtensions = next;
  }

  private async rollbackDisabledChanges(
    loaded: ExtensionInfo[],
    unloaded: ExtensionInfo[],
    cause: unknown,
  ): Promise<never> {
    const rollbackErrors: string[] = [];
    for (const extension of loaded.reverse()) {
      // eslint-disable-next-line react-doctor/async-await-in-loop -- Undo successful activations in reverse order.
      if (!(await this.unloadPackageRuntime(extension.packageName))) {
        rollbackErrors.push(`could not unload '${extension.id}'`);
      }
    }
    for (const extension of unloaded.reverse()) {
      // eslint-disable-next-line react-doctor/async-await-in-loop -- Restore earlier teardown steps in reverse order before completing rollback.
      const result = await this.loadPackageRuntime(extension.packageName);
      if (!result.success) {
        rollbackErrors.push(
          result.error ?? `could not reload '${extension.id}'`,
        );
      }
    }
    const reason = cause instanceof Error ? cause.message : String(cause);
    if (rollbackErrors.length > 0) {
      throw new Error(
        `${reason}; rollback failed: ${rollbackErrors.join(", ")}`,
      );
    }
    throw cause;
  }

  // ===========================================================================
  // Package Loading, Unloading & Crash Recovery
  // ===========================================================================

  discoverPackages(): Promise<string[]> {
    return this.loader.discoverPackages();
  }

  getLoadedPackages(): string[] {
    return this.loader
      .getLoadedPackages()
      .map(({ packageName }) => packageName);
  }

  private async loadPackageRuntime(
    packageName: string,
    config?: Record<string, unknown>,
  ): Promise<LoadResult> {
    let info = this.getCachedPackageInfo(packageName);
    if (!info) {
      const loaded = await this.loader.getPackageInfo(packageName);
      if (loaded) {
        info = loaded;
        this.cachePackageDescriptor(info);
      }
    }

    if (info) await this.initializePackageInfo(info);
    if (!info) {
      return {
        packageName,
        extensionId: "",
        success: false,
        error: `Package metadata is unavailable for '${packageName}'`,
      };
    }
    if (!this.hostServices.isConfigured(info)) {
      return {
        packageName,
        extensionId: info.extensionId,
        success: false,
        error: `Extension '${info.extensionId}' requires configuration`,
        packageInfo: info,
      };
    }

    const builtIn = this.getBuiltIn(packageName);
    if (builtIn) return this.loadBuiltInExtension(builtIn);

    const hostConfig = this.hostServices.getConfigValues(info.extensionId);
    const result = await this.loader.loadPackage(
      packageName,
      config ?? hostConfig,
    );

    if (result.success && result.packageInfo) {
      this.recordLoadedExtension(result.packageName, result.packageInfo);
    } else if (!result.success) {
      this.recovery.recordStartFailure(info.extensionId);
      this.hostServices.releaseRuntime(info.extensionId);
    }

    return result;
  }

  /**
   * An installed extension crashed, ran out of memory or stopped answering.
   * Start it again from its saved data, unless it keeps happening. Its open
   * card stays in place meanwhile instead of closing and opening again.
   */
  private recoverPackage(extensionId: string, reason: Error): void {
    if (this.destruction) return;
    const name = this.packageInfoCache.get(extensionId)?.name ?? extensionId;
    this.config.logger.error(`[${extensionId}]`, reason.message);
    const mayRestart = this.recovery.prepareRestart(extensionId);
    this.enqueueLifecycle(async () => {
      const info = this.packageInfoCache.get(extensionId);
      // It may have been turned off or removed in the meantime.
      if (!info) return;
      this.recovering = true;
      let running = false;
      try {
        if (!(await this.unloadPackageRuntime(info.packageName))) return;
        if (mayRestart()) {
          const result = await this.loadPackageRuntime(info.packageName);
          running = result.success;
          if (!result.success)
            this.reportPackageFailure(info.packageName, result.error);
        } else {
          this.config.logger.error(
            `[${extensionId}]`,
            `${name} keeps stopping, so it stays off until someone retries it.`,
          );
        }
      } finally {
        this.recovering = false;
        this.config.events.slotsChanged();
      }
      if (!running) this.recovery.recordCrashStop(extensionId);
    }).catch((error: unknown) => this.reportPackageFailure(extensionId, error));
  }

  private async unloadPackageRuntime(packageName: string): Promise<boolean> {
    const extension = this.loadedExtensions.find(
      (ext) => ext.packageName === packageName,
    );
    if (!extension) return false;

    const success = this.isBuiltIn(packageName)
      ? await this.registry.unregister(extension.id)
      : await this.loader.unloadPackage(packageName);
    if (success) {
      this.hostServices.releaseRuntime(extension.id);
      this.loadedExtensions = this.loadedExtensions.filter(
        (ext) => ext.packageName !== packageName,
      );
    }

    return success;
  }

  // ===========================================================================
  // Slots & Registry Inspection
  // ===========================================================================

  getAllSlots(): SlotInfo[] {
    return this.inOrder(
      this.registry.getSlots(),
      (slot) => slot.extensionId,
    ).map(({ extensionId, instanceId, slot }) => ({
      instanceId,
      extensionId,
      slotId: slot.id,
      label: slot.label,
      icon: slot.icon,
      priority: slot.priority,
      ...(slot.suggestion ? { suggestion: slot.suggestion } : {}),
    }));
  }

  /** Extensions keep their place, whichever starts first or starts again. */
  private inOrder<T>(
    entries: readonly T[],
    extensionIdOf: (entry: T) => string,
  ): T[] {
    const ids = [...this.packageInfoCache.keys()];
    return [...entries].sort(
      (a, b) => ids.indexOf(extensionIdOf(a)) - ids.indexOf(extensionIdOf(b)),
    );
  }

  getSlotState({ slotId, instanceId }: SlotTarget): SerializedSlotState | null {
    const entry = this.registry.getSlot(slotId);
    if (!entry || entry.instanceId !== instanceId) return null;
    try {
      return serializeSlotState(entry.slot.state.getState());
    } catch (error) {
      this.config.logger.error("Cannot read extension card", slotId, error);
      return null;
    }
  }

  async executeSlotAction(
    { slotId, instanceId }: SlotTarget,
    request: SlotActionRequest,
  ): Promise<OperationResult> {
    try {
      const entry = this.registry.getSlot(slotId);
      if (!entry || entry.instanceId !== instanceId)
        return {
          success: false,
          error: "This card has changed. Reopen it and try again.",
        };
      await dispatchSlotAction(entry.slot.state.getState(), request);
      return { success: true };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  getStats() {
    const stats = this.registry.getStats();
    return { extensionCount: stats.extensionCount, toolCount: stats.toolCount };
  }

  getRegistry(): ExtensionRegistry {
    return this.registry;
  }

  getLoader(): ExtensionLoader {
    return this.loader;
  }

  // ===========================================================================
  // Teardown & Internal Package Bookkeeping
  // ===========================================================================

  private async destroyRuntime(): Promise<void> {
    for (const unsubscribe of this.slotStateUnsubscribers.values())
      unsubscribe();
    for (const unsubscribe of this.registryUnsubscribers) unsubscribe();

    this.slotStateUnsubscribers.clear();
    this.registryUnsubscribers = [];
    this.loadedExtensions = [];
    this.hostServices.destroy();

    await this.registry.destroy();
    this.initialized = false;
  }

  private isExtensionDisabled(extensionId: string): boolean {
    return this.disabledExtensions.has(extensionId);
  }

  private isLoaded(extensionId: string): boolean {
    return this.loadedExtensions.some(({ id }) => id === extensionId);
  }

  /** Lumen's own extensions act on a request without asking again. */
  private isAlwaysAllowed(extensionId: string): boolean {
    return this.config.builtInExtensions.some(
      ({ descriptor }) => descriptor.extensionId === extensionId,
    );
  }

  private getBuiltIn(
    packageName: string,
  ): BuiltInExtensionDefinition | undefined {
    return this.config.builtInExtensions.find(
      ({ descriptor }) => descriptor.packageName === packageName,
    );
  }

  private isBuiltIn(packageName: string): boolean {
    return Boolean(this.getBuiltIn(packageName));
  }

  private evictPackage(extensionId: string): void {
    this.recovery.evict(extensionId);
    this.packageInfoCache.delete(extensionId);
    this.hostServices.evict(extensionId);
  }

  private reportPackageFailure(packageName: string, error: unknown): void {
    this.config.logger.error(
      `Extension package '${packageName}' could not be initialized:`,
      error instanceof Error ? error.message : String(error),
    );
  }

  private getCachedPackageInfo(
    packageName: string,
  ): ExtensionPackageDescriptor | undefined {
    for (const info of this.packageInfoCache.values()) {
      if (info.packageName === packageName) return info;
    }
    return undefined;
  }

  private recordLoadedExtension(
    packageName: string,
    info: ExtensionPackageDescriptor,
  ): void {
    this.recovery.clearFailure(info.extensionId);
    const extension = toExtensionInfo(packageName, info, false);
    const existingIndex = this.loadedExtensions.findIndex(
      (loaded) => loaded.packageName === packageName,
    );
    if (existingIndex === -1) {
      this.loadedExtensions = this.inOrder(
        [...this.loadedExtensions, extension],
        ({ id }) => id,
      );
    } else {
      this.loadedExtensions[existingIndex] = extension;
    }
  }

  private async initializePackageInfo(
    info: ExtensionPackageDescriptor,
  ): Promise<void> {
    if (
      !this.isBuiltIn(info.packageName) &&
      isFirstPartyId(info.extensionId) &&
      (info.packageName !== "@vokality/ragdoll-extension-" + info.extensionId ||
        !(await this.config.verifyFirstParty?.(info.extensionId, info.version)))
    ) {
      throw new Error("Unverified Vokality package " + info.extensionId);
    }
    this.cachePackageDescriptor(info);
    // Required packages override disabled preferences saved before a metadata change.
    if (!info.canDisable) this.disabledExtensions.delete(info.extensionId);
    await this.hostServices.initializePackage(info);
  }

  private cachePackageDescriptor(descriptor: ExtensionPackageDescriptor): void {
    if (this.config.retiredExtensionIds.has(descriptor.extensionId)) {
      throw new Error(
        `Extension id '${descriptor.extensionId}' is reserved for a retired built-in`,
      );
    }
    const existingId = this.packageInfoCache.get(descriptor.extensionId);
    if (existingId && existingId.packageName !== descriptor.packageName) {
      throw new Error(
        `Extension id '${descriptor.extensionId}' is declared by both '${existingId.packageName}' and '${descriptor.packageName}'`,
      );
    }
    const existingPackage = this.getCachedPackageInfo(descriptor.packageName);
    if (
      existingPackage &&
      existingPackage.extensionId !== descriptor.extensionId
    ) {
      throw new Error(
        `Package '${descriptor.packageName}' declares multiple extension ids`,
      );
    }
    this.packageInfoCache.set(descriptor.extensionId, descriptor);
  }
}

function toExtensionInfo(
  packageName: string,
  info: ExtensionPackageDescriptor,
  activationFailed: boolean,
): ExtensionInfo {
  const { version, capabilities, requiredCapabilities, optionalCapabilities } =
    info;
  return {
    packageName,
    id: info.extensionId,
    name: info.name,
    description: info.description ?? "",
    canDisable: info.canDisable,
    manifest: {
      version,
      capabilities,
      requiredCapabilities,
      optionalCapabilities,
    },
    ...(activationFailed ? { activationFailed: true } : {}),
    hasConfigSchema: Boolean(info.configSchema),
    hasOAuth: Boolean(info.oauth),
  };
}

function validateBuiltInIdentity(
  descriptor: ExtensionPackageDescriptor,
  manifest: ExtensionManifest,
): void {
  if (
    descriptor.extensionId !== manifest.id ||
    descriptor.name !== manifest.name ||
    descriptor.version !== manifest.version
  ) {
    throw new Error(
      `Built-in package '${descriptor.packageName}' runtime identity does not match its package manifest`,
    );
  }
}
