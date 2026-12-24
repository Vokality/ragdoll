/**
 * Extension Manager - Orchestrates the extension system in the Electron main process.
 *
 * Responsibilities:
 * - Manages the ExtensionRegistry lifecycle
 * - Provides ExtensionHostEnvironment to extensions (including OAuth/Config)
 * - Discovers installed packages and runs each in a process of its own
 * - Coordinates extension configuration and OAuth services
 * - Syncs state changes to the renderer via IPC
 */

import {
  approvalDetails,
  readableLabel,
  withoutGeneratedIds,
} from "../domain/approval-details.js";
import {
  isApproved,
  submittedForm,
  type AgentToolCallOptions,
  type AgentToolOutcome,
} from "../domain/tool-outcome.js";
import { conversationViewSourceSchema } from "../domain/conversation.js";
import type {
  SlotTarget,
  SlotChangeEvent,
  SlotInfo,
  ExtensionInfo,
} from "../../shared/extensions.js";
import { isFirstPartyId } from "../../shared/first-party.js";
import type { OperationResult } from "../../shared/operation.js";
import type { StartExtensionProcess } from "../extension-isolation/extension-process.js";
import {
  createIsolatedExtension,
  type IsolationTiming,
} from "../extension-isolation/isolated-extension.js";
import { createRateLimit } from "../rate-limit.js";
import {
  dispatchSlotAction,
  type SlotActionRequest,
  type SlotStateStore,
} from "@vokality/ragdoll-extensions/slots";
import {
  createRegistry,
  type ExtensionRegistry,
  type ToolDefinition,
  type JsonValue,
  type NotificationRequest,
  type ExtensionHostEnvironment,
  type ExtensionHostCapability,
  type ExtensionManifest,
  type HostSignals,
  type HostTimersCapability,
  type ConfigSchema,
  type ConfigValues,
  type ConversationEventInput,
  type OAuthConfig,
  type RegistryCapabilityEvent,
  type RagdollExtension,
  type SerializedSlotState,
  serializeSlotState,
} from "@vokality/ragdoll-extensions";
import {
  createLoader,
  type ExtensionLoader,
  type ExtensionLoaderConfig,
  type ExtensionPackageDescriptor,
  type LoadResult,
  capabilityMismatch,
  wrapExtensionWithPackageManifest,
} from "@vokality/ragdoll-extensions/loader";
import { OAuthManager } from "./oauth-manager.js";
import { ConfigManager } from "./config-manager.js";
import { DailyActivityService } from "./daily-activity-service.js";
import { createHostSchedulerCapability } from "./host-scheduler-capability.js";
import type { ExtensionStorage } from "../infrastructure/extension-storage.js";
import type { ExtensionMessageBus } from "./extension-message-bus.js";
import type { ExtensionConversationEventPublisher } from "./conversation-event-service.js";
import type { ExtensionHostDataStore } from "../infrastructure/extension-host-data-repository.js";
import type { OAuthRedirectService } from "./oauth-loopback-service.js";
import type { ServiceLogger } from "./service-logger.js";

// =============================================================================
// Types
// =============================================================================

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

// =============================================================================
// Extension Manager
// =============================================================================

/** Lumen's own tools. An extension cannot use one of these names. */
const RESERVED_TOOL_PREFIX = "lumen_";
/** Characters of JSON: room for years of records, but not for a runaway loop. */
const INSTALLED_STORAGE_LIMIT = 10_000_000;

export class ExtensionManager {
  private registry: ExtensionRegistry;
  private loader: ExtensionLoader;
  private config: ExtensionManagerConfig;
  private initialized = false;
  private lifecycleQueue = Promise.resolve();
  private destruction: Promise<void> | null = null;
  private readonly quitting = new AbortController();
  private slotStateUnsubscribers = new Map<string, () => void>();
  private registryUnsubscribers: Array<() => void> = [];

  // Per-extension state management
  private oauthManagers = new Map<string, OAuthManager>();
  private configManagers = new Map<string, ConfigManager>();
  private packageInfoCache = new Map<string, ExtensionPackageDescriptor>();
  private loadedExtensions: ExtensionInfo[] = [];
  private readonly daily = new DailyActivityService();
  /** Why an extension that is turned on does not run. It waits for a retry. */
  private readonly failedActivations = new Map<
    string,
    "never-started" | "keeps-stopping"
  >();
  private reportedStopped: string | null = null;
  /** Lifecycle work runs one at a time, so one flag covers every restart. */
  private recovering = false;
  /** How often each extension may still be started again after it stopped. */
  private readonly restarts = new Map<string, () => boolean>();

  retryExtension(id: string): Promise<void> {
    return this.enqueueLifecycle(async () => {
      const info = this.packageInfoCache.get(id);
      if (
        !info ||
        !this.failedActivations.has(id) ||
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

  private disabledExtensions: Set<string>;

  initialize(): Promise<void> {
    return this.enqueueLifecycle(() => this.initializeRuntime());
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
    return this.enqueueLifecycle(() =>
      this.reloadPackageRuntime(packageName, values),
    );
  }

  destroy(): Promise<void> {
    if (!this.destruction) {
      this.destruction = this.enqueueLifecycle(() => this.destroyRuntime());
      this.quitting.abort();
    }
    return this.destruction;
  }

  private enqueueLifecycle<T>(operation: () => Promise<T>): Promise<T> {
    if (this.destruction)
      return Promise.reject(new Error("Extension manager is shutting down"));
    const result = this.lifecycleQueue.then(operation);
    const report = () => this.reportStoppedExtension();
    this.lifecycleQueue = result.then(report, report);
    return result;
  }

  /** The name of an extension that is off because it kept stopping, if any. */
  getStoppedExtension(): string | null {
    for (const [extensionId, failure] of this.failedActivations) {
      const info = this.packageInfoCache.get(extensionId);
      if (
        info &&
        failure === "keeps-stopping" &&
        !this.isExtensionDisabled(extensionId)
      )
        return info.name;
    }
    return null;
  }

  private reportStoppedExtension(): void {
    const name = this.getStoppedExtension();
    if (name === this.reportedStopped || this.destruction) return;
    this.reportedStopped = name;
    this.config.events.stoppedExtensionChanged(name);
  }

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

    // Use getHostEnvironment to provide extension-specific capabilities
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
      getHostEnvironment: (manifest) => this.createHostEnvironment(manifest),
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
  // Host Environment Creation
  // ===========================================================================

  private createHostEnvironment(
    manifest: ExtensionManifest,
    builtIn = false,
  ): ExtensionHostEnvironment {
    const extensionId = manifest.id;
    const packageInfo = this.packageInfoCache.get(extensionId);

    const requestedCapabilities = new Set<ExtensionHostCapability>([
      ...manifest.requiredCapabilities,
      ...manifest.optionalCapabilities,
    ]);
    const capabilities = new Set<ExtensionHostCapability>();

    if (
      requestedCapabilities.has("notifications") &&
      this.config.onNotification
    ) {
      capabilities.add("notifications");
    }

    const canPublishConversationEvents =
      requestedCapabilities.has("conversationEvents");
    if (canPublishConversationEvents) {
      capabilities.add("conversationEvents");
    }

    if (packageInfo?.oauth) {
      capabilities.add("oauth");
    }
    if (packageInfo?.configSchema) {
      capabilities.add("config");
    }

    const logger = requestedCapabilities.has("logger")
      ? {
          debug: (message: string, metadata?: Record<string, unknown>) =>
            this.config.logger.debug(`[${extensionId}]`, message, metadata),
          info: (message: string, metadata?: Record<string, unknown>) =>
            this.config.logger.info(`[${extensionId}]`, message, metadata),
          warn: (message: string, metadata?: Record<string, unknown>) =>
            this.config.logger.warn(`[${extensionId}]`, message, metadata),
          error: (message: string, metadata?: Record<string, unknown>) =>
            this.config.logger.error(`[${extensionId}]`, message, metadata),
        }
      : undefined;

    const storage = requestedCapabilities.has("storage")
      ? this.config.storage.forExtension(
          extensionId,
          builtIn ? undefined : INSTALLED_STORAGE_LIMIT,
        )
      : undefined;
    const { onNotification } = this.config;
    const notifications =
      requestedCapabilities.has("notifications") && onNotification
        ? (request: NotificationRequest) =>
            onNotification(
              request,
              this.notificationSlot(extensionId, request.slotId),
            )
        : undefined;
    const ipc = requestedCapabilities.has("ipc")
      ? this.createIpcCapability(extensionId)
      : undefined;
    const timers = requestedCapabilities.has("timers")
      ? this.config.timers
      : undefined;
    const scheduler = requestedCapabilities.has("scheduler")
      ? createHostSchedulerCapability(this.config.timers)
      : undefined;
    const grant = <K extends keyof HostSignals>(
      key: K,
    ): HostSignals[K] | undefined => {
      if (!requestedCapabilities.has(key) || !this.config.signals)
        return undefined;
      capabilities.add(key);
      return this.config.signals[key];
    };
    const dailyActivity =
      (builtIn || isFirstPartyId(extensionId)) &&
      requestedCapabilities.has("dailyActivity")
        ? this.daily.grant(extensionId)
        : undefined;
    if (dailyActivity) capabilities.add("dailyActivity");
    if (storage) capabilities.add("storage");
    if (ipc) capabilities.add("ipc");
    if (timers) capabilities.add("timers");
    if (scheduler) capabilities.add("scheduler");
    if (logger) capabilities.add("logger");
    const conversationEvents = canPublishConversationEvents
      ? {
          publish: (event: ConversationEventInput) =>
            this.config.conversationEvents.publish(extensionId, event),
        }
      : undefined;

    // Get OAuth capability if extension requires it
    const oauth = packageInfo?.oauth
      ? this.getOrCreateOAuthManager(
          extensionId,
          packageInfo.oauth,
          packageInfo.configSchema,
        )
      : undefined;

    // Get Config capability if extension has config schema
    const config = packageInfo?.configSchema
      ? this.getOrCreateConfigManager(extensionId, packageInfo.configSchema)
      : undefined;

    return {
      capabilities,
      dailyActivity,
      lifecycle: grant("lifecycle"),
      appWindow: grant("appWindow"),
      power: grant("power"),
      connectivity: grant("connectivity"),
      storage,
      notifications,
      conversationEvents,
      logger,
      ipc,
      timers,
      scheduler,
      oauth,
      config,
    };
  }

  /** An extension can only point a notification at one of its own cards. */
  private notificationSlot(
    extensionId: string,
    requested?: string,
  ): string | null {
    const slots =
      this.registry.getContributionMetadata(extensionId)?.slots ?? [];
    if (requested !== undefined)
      return slots.includes(requested) ? requested : null;
    return slots.length === 1 ? (slots[0] ?? null) : null;
  }

  private createIpcCapability(extensionId: string) {
    return this.config.messageBus.forExtension(extensionId);
  }

  // ===========================================================================
  // OAuth Management
  // ===========================================================================

  private getOrCreateOAuthManager(
    extensionId: string,
    oauthConfig: OAuthConfig,
    configSchema?: ConfigSchema,
  ): OAuthManager {
    const existingManager = this.oauthManagers.get(extensionId);
    if (existingManager) return existingManager;

    const clientIdField = configSchema?.[oauthConfig.clientIdConfigKey];
    if (!clientIdField || clientIdField.type !== "string") {
      throw new Error(
        `OAuth extension '${extensionId}' must declare string config field '${oauthConfig.clientIdConfigKey}'`,
      );
    }
    const configManager = this.getOrCreateConfigManager(
      extensionId,
      configSchema,
    );

    const manager = new OAuthManager({
      oauthConfig,
      extensionId,
      getClientId: () => {
        const clientId =
          configManager.getValues()[oauthConfig.clientIdConfigKey];
        return typeof clientId === "string" ? clientId : "";
      },
      redirects: this.config.oauthRedirects,
      loadTokens: () => this.config.hostData.loadOAuthTokens(extensionId),
      saveTokens: (tokens) =>
        this.config.hostData.saveOAuthTokens(extensionId, tokens),
      clearTokens: () => this.config.hostData.clearOAuthTokens(extensionId),
      openExternal: this.config.openExternal,
      events: {
        connected: () => this.config.events.oauthConnected(extensionId),
        failed: (error) => this.config.events.oauthFailed(extensionId, error),
      },
      fetch: this.config.request,
      logger: this.config.logger,
      timers: this.config.timers,
      now: this.config.now,
    });

    this.oauthManagers.set(extensionId, manager);
    return manager;
  }

  /**
   * Get OAuth state for an extension.
   */
  getOAuthState(extensionId: string) {
    return this.oauthManagers.get(extensionId)?.getState();
  }

  /**
   * Start OAuth flow for an extension.
   */
  async startOAuthFlow(extensionId: string): Promise<string> {
    const manager = this.oauthManagers.get(extensionId);
    if (!manager) {
      throw new Error(`No OAuth manager for extension: ${extensionId}`);
    }
    return manager.startFlow();
  }

  /**
   * Disconnect OAuth for an extension.
   */
  async disconnectOAuth(extensionId: string): Promise<void> {
    const manager = this.oauthManagers.get(extensionId);
    if (!manager) {
      throw new Error(`No OAuth manager for extension: ${extensionId}`);
    }
    await manager.disconnect();
  }

  // ===========================================================================
  // Config Management
  // ===========================================================================

  private getOrCreateConfigManager(
    extensionId: string,
    schema: ConfigSchema,
  ): ConfigManager {
    const existingManager = this.configManagers.get(extensionId);
    if (existingManager) return existingManager;

    const manager = new ConfigManager({
      extensionId,
      schema,
      loadValues: (): Promise<ConfigValues | null> =>
        this.config.hostData.loadConfig(extensionId, schema),
      saveValues: (values) =>
        this.config.hostData.saveConfig(extensionId, schema, values),
      logger: this.config.logger,
    });

    this.configManagers.set(extensionId, manager);
    return manager;
  }

  /**
   * Get config status for an extension.
   */
  getConfigStatus(extensionId: string) {
    return this.configManagers.get(extensionId)?.getStatus();
  }

  /**
   * Get config schema for an extension.
   */
  getConfigSchema(extensionId: string): ConfigSchema | null {
    return this.configManagers.get(extensionId)?.getSchema() ?? null;
  }

  private async setConfigValuesRuntime(
    extensionId: string,
    values: ConfigValues,
  ): Promise<void> {
    const manager = this.configManagers.get(extensionId);
    if (!manager) {
      throw new Error(`No config manager for extension: ${extensionId}`);
    }
    const descriptor = this.packageInfoCache.get(extensionId);
    if (!descriptor) throw new Error(`Unknown extension: ${extensionId}`);
    const previousValues = manager.getValues();
    await manager.setValues(values);

    const clientIdKey = descriptor.oauth?.clientIdConfigKey;
    if (
      clientIdKey &&
      clientIdKey in values &&
      previousValues[clientIdKey] !== values[clientIdKey]
    ) {
      await this.oauthManagers.get(extensionId)?.disconnect();
    }

    const loaded = this.loadedExtensions.some(({ id }) => id === extensionId);
    if (!manager.isConfigured() && loaded) {
      await this.unloadPackageRuntime(descriptor.packageName);
    } else if (
      manager.isConfigured() &&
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
  // Initialization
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
          this.failedActivations.set(descriptor.extensionId, "never-started");
        else this.evictPackage(descriptor.extensionId);
        this.reportPackageFailure(descriptor.packageName, error);
      }
    }

    for (const definition of this.config.builtInExtensions) {
      const descriptor = definition.descriptor;
      if (
        this.failedActivations.has(descriptor.extensionId) ||
        this.isExtensionDisabled(descriptor.extensionId) ||
        !this.isConfigured(descriptor)
      ) {
        continue;
      }
      // eslint-disable-next-line react-doctor/async-await-in-loop -- Registration order determines slot order.
      const result = await this.loadBuiltInExtension(definition);
      if (!result.success) {
        this.failedActivations.set(descriptor.extensionId, "never-started");
        this.reportPackageFailure(descriptor.packageName, result.error);
      }
    }

    await this.discoverAndLoadPackagesRuntime();
    this.initialized = true;
  }

  private async loadBuiltInExtension(
    definition: BuiltInExtensionDefinition,
  ): Promise<LoadResult> {
    const descriptor = definition.descriptor;
    if (this.loadedExtensions.some(({ id }) => id === descriptor.extensionId)) {
      return {
        packageName: descriptor.packageName,
        extensionId: descriptor.extensionId,
        success: true,
        packageInfo: descriptor,
      };
    }

    try {
      const runtimeExtension = definition.createExtension();
      this.validateBuiltInIdentity(descriptor, runtimeExtension.manifest);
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
        host: this.createHostEnvironment(extension.manifest, true),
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
      this.daily.release(descriptor.extensionId);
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

  // ===========================================================================
  // Package Discovery and Loading
  // ===========================================================================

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

      if (this.isExtensionDisabled(info.extensionId)) {
        continue;
      }

      if (!this.isConfigured(info)) {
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

  private isExtensionDisabled(extensionId: string): boolean {
    return this.disabledExtensions.has(extensionId);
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
    const subscriptions =
      event.capabilityType === "slot" ? this.slotStateUnsubscribers : undefined;
    const unsubscribe = subscriptions?.get(event.capabilityId);
    unsubscribe?.();
    subscriptions?.delete(event.capabilityId);
    if (event.capabilityType === "slot") this.slotsChanged();
    if (event.capabilityType === "view")
      this.config.events.viewsChanged(event.extensionId);
  }

  private slotsChanged(): void {
    if (!this.recovering) this.config.events.slotsChanged();
  }

  // ===========================================================================
  // Public API - Tools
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

  async executeTool(
    toolName: string,
    args: Record<string, unknown>,
    { signal, onProgress, exchanges, background }: AgentToolCallOptions = {},
  ): Promise<AgentToolOutcome> {
    const owner = this.registry.getToolOwner(toolName);
    if (
      owner?.effect === "destructive" &&
      !isApproved(exchanges) &&
      (background || !this.isAlwaysAllowed(owner.extensionId)) &&
      // Let invalid calls fail below instead of asking about them.
      (await this.registry.validateTool(toolName, args)).valid
    ) {
      const confirmation = await this.registry.getToolConfirmation(
        toolName,
        args,
      );
      return {
        status: "input-required",
        success: false,
        request: {
          kind: "approval",
          message:
            confirmation ??
            `Allow ${owner.extensionName} to run “${readableLabel(toolName)}”?`,
          details: approvalDetails(
            confirmation ? withoutGeneratedIds(args) : args,
          ),
          canRemember: false,
        },
      };
    }
    const { view, inputRequired, ...result } = await this.registry.executeTool(
      toolName,
      args,
      {
        signal,
        reportProgress: onProgress,
        input: submittedForm(exchanges),
      },
    );
    if (inputRequired) {
      const { state, ...form } = inputRequired;
      return {
        status: "input-required",
        success: false,
        request: { kind: "form", ...form },
        state,
      };
    }
    if (!result.success && owner?.effect === "read")
      return { ...result, noEffect: true };
    if (!view || !owner) return result;
    const definition = this.registry.getView(owner.extensionId, view.id)?.view;
    if (!definition) {
      this.config.logger.warn(
        `[${owner.extensionId}]`,
        `Tool '${toolName}' returned unknown view '${view.id}'`,
      );
      return result;
    }
    const source = conversationViewSourceSchema.safeParse({
      type: "extension",
      extensionId: owner.extensionId,
      viewId: view.id,
      icon: definition.icon,
      params: view.params,
    });
    // The action already happened. A view Lumen cannot save must not undo it.
    if (!source.success) {
      this.config.logger.warn(
        `[${owner.extensionId}]`,
        `Tool '${toolName}' returned a view Lumen cannot save`,
        source.error,
      );
      return result;
    }
    return {
      ...result,
      view: { label: definition.label, source: source.data },
    };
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

  // ===========================================================================
  // Public API - Extension Info
  // ===========================================================================

  getAvailableExtensions(): readonly ExtensionInfo[] {
    return this.loadedExtensions;
  }

  /**
   * Get all discovered extensions, including those not yet loaded/configured.
   * This is useful for showing extensions that need configuration in the UI.
   */
  getDiscoveredExtensions(): ExtensionInfo[] {
    const discovered: ExtensionInfo[] = [];

    for (const [extensionId, info] of this.packageInfoCache) {
      // Check if already in loaded extensions
      const isLoaded = this.loadedExtensions.some(
        (ext) => ext.id === extensionId,
      );

      if (!isLoaded) {
        discovered.push({
          packageName: info.packageName,
          id: extensionId,
          name: info.name,
          description: info.description ?? "",
          canDisable: info.canDisable,
          manifest: extensionManifest(info),
          ...(this.failedActivations.has(extensionId)
            ? { activationFailed: true }
            : {}),
          hasConfigSchema: !!info.configSchema,
          hasOAuth: !!info.oauth,
        });
      }
    }

    // Combine loaded + discovered (deduplicated)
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
      if (!extension) continue;
      if (!extension.canDisable) {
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
        const isLoaded = this.loadedExtensions.some(
          ({ id }) => id === extension.id,
        );
        if (
          isLoaded &&
          // eslint-disable-next-line react-doctor/async-await-in-loop -- Record successful teardown in order so a later failure can roll it back in reverse.
          !(await this.unloadPackageRuntime(extension.packageName))
        ) {
          throw new Error(`Failed to disable extension '${extension.id}'`);
        }
        if (isLoaded) unloaded.push(extension);
      }
      for (const extension of toEnable) {
        const descriptor = this.packageInfoCache.get(extension.id);
        if (!descriptor) {
          throw new Error(
            `Package metadata is unavailable for '${extension.id}'`,
          );
        }
        if (!this.isConfigured(descriptor)) continue;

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
      const reason = error instanceof Error ? error.message : String(error);
      if (rollbackErrors.length > 0) {
        throw new Error(
          `${reason}; rollback failed: ${rollbackErrors.join(", ")}`,
        );
      }
      throw error;
    }
    this.disabledExtensions = next;
  }

  // ===========================================================================
  // Public API - State Channels
  // ===========================================================================

  getStateChannels() {
    return this.registry.getStateChannels().map(({ extensionId, channel }) => ({
      extensionId,
      channelId: channel.id,
      description: channel.description,
      getState: () => channel.getState(),
    }));
  }

  // ===========================================================================
  // Public API - Package Management
  // ===========================================================================

  async discoverPackages(): Promise<string[]> {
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
    // Check if package info is cached, if not load it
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
    if (!this.isConfigured(info)) {
      return {
        packageName,
        extensionId: info.extensionId,
        success: false,
        error: `Extension '${info.extensionId}' requires configuration`,
        packageInfo: info,
      };
    }

    const builtIn = this.config.builtInExtensions.find(
      ({ descriptor }) => descriptor.packageName === packageName,
    );
    if (builtIn) return this.loadBuiltInExtension(builtIn);

    const hostConfig = this.configManagers.get(info.extensionId)?.getValues();
    const result = await this.loader.loadPackage(
      packageName,
      config ?? hostConfig,
    );

    if (result.success && result.packageInfo) {
      this.recordLoadedExtension(result.packageName, result.packageInfo);
    } else if (!result.success) {
      this.failedActivations.set(info.extensionId, "never-started");
      this.daily.release(info.extensionId);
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
    const mayRestart =
      this.restarts.get(extensionId) ?? createRateLimit(3, 5 * 60_000);
    this.restarts.set(extensionId, mayRestart);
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
      if (!running) this.failedActivations.set(extensionId, "keeps-stopping");
    }).catch((error: unknown) => this.reportPackageFailure(extensionId, error));
  }

  private async unloadPackageRuntime(packageName: string): Promise<boolean> {
    const extension = this.loadedExtensions.find(
      (ext) => ext.packageName === packageName,
    );
    if (!extension) {
      return false;
    }

    const builtIn = this.config.builtInExtensions.some(
      ({ descriptor }) => descriptor.packageName === packageName,
    );
    const success = builtIn
      ? await this.registry.unregister(extension.id)
      : await this.loader.unloadPackage(packageName);
    if (success) {
      this.daily.release(extension.id);
      this.loadedExtensions = this.loadedExtensions.filter(
        (ext) => ext.packageName !== packageName,
      );
    }

    return success;
  }

  private async reloadPackageRuntime(
    packageName: string,
    config?: Record<string, unknown>,
  ): Promise<LoadResult> {
    await this.unloadPackageRuntime(packageName);
    return this.loadPackageRuntime(packageName, config);
  }

  // ===========================================================================
  // Public API - Slots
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

  // ===========================================================================
  // Public API - Registry
  // ===========================================================================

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
  // Lifecycle
  // ===========================================================================

  private async destroyRuntime(): Promise<void> {
    for (const unsubscribe of this.slotStateUnsubscribers.values())
      unsubscribe();
    for (const unsubscribe of this.registryUnsubscribers) unsubscribe();
    for (const manager of this.oauthManagers.values()) manager.destroy();
    for (const manager of this.configManagers.values()) manager.destroy();

    this.slotStateUnsubscribers.clear();
    this.registryUnsubscribers = [];
    this.oauthManagers.clear();
    this.configManagers.clear();
    this.loadedExtensions = [];
    this.config.messageBus.clear();

    this.daily.destroy();
    await this.registry.destroy();
    this.initialized = false;
  }

  /** Lumen's own extensions act on a request without asking again. */
  private isAlwaysAllowed(extensionId: string): boolean {
    return this.config.builtInExtensions.some(
      ({ descriptor }) => descriptor.extensionId === extensionId,
    );
  }

  private isBuiltIn(packageName: string): boolean {
    return this.config.builtInExtensions.some(
      ({ descriptor }) => descriptor.packageName === packageName,
    );
  }

  private evictPackage(extensionId: string): void {
    this.failedActivations.delete(extensionId);
    this.restarts.delete(extensionId);
    this.packageInfoCache.delete(extensionId);
    this.configManagers.get(extensionId)?.destroy();
    this.configManagers.delete(extensionId);
    this.oauthManagers.get(extensionId)?.destroy();
    this.oauthManagers.delete(extensionId);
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
    this.failedActivations.delete(info.extensionId);
    const extension: ExtensionInfo = {
      packageName,
      id: info.extensionId,
      name: info.name,
      description: info.description ?? "",
      canDisable: info.canDisable,
      manifest: extensionManifest(info),
      hasConfigSchema: Boolean(info.configSchema),
      hasOAuth: Boolean(info.oauth),
    };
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
    )
      throw new Error("Unverified Vokality package " + info.extensionId);
    this.cachePackageDescriptor(info);
    // Required packages override disabled preferences saved before a metadata change.
    if (!info.canDisable) this.disabledExtensions.delete(info.extensionId);
    if (info.configSchema) {
      await this.getOrCreateConfigManager(
        info.extensionId,
        info.configSchema,
      ).initialize();
    }
    if (info.oauth) {
      await this.getOrCreateOAuthManager(
        info.extensionId,
        info.oauth,
        info.configSchema,
      ).initialize();
    }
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

  private isConfigured(descriptor: ExtensionPackageDescriptor): boolean {
    return (
      !descriptor.configSchema ||
      this.configManagers.get(descriptor.extensionId)?.isConfigured() === true
    );
  }

  private validateBuiltInIdentity(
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
}

function extensionManifest(info: ExtensionPackageDescriptor) {
  const { version, capabilities, requiredCapabilities, optionalCapabilities } =
    info;
  return { version, capabilities, requiredCapabilities, optionalCapabilities };
}
