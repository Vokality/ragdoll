import { isFirstPartyId } from "../../shared/first-party.js";
import type {
  ConfigSchema,
  ConfigValues,
  ConversationEventInput,
  ExtensionHostCapability,
  ExtensionHostEnvironment,
  ExtensionManifest,
  HostSignals,
  HostTimersCapability,
  NotificationRequest,
  OAuthConfig,
} from "@vokality/ragdoll-extensions";
import type { ExtensionPackageDescriptor } from "@vokality/ragdoll-extensions/loader";
import type { ExtensionHostDataStore } from "../infrastructure/extension-host-data-repository.js";
import type { ExtensionStorage } from "../infrastructure/extension-storage.js";
import { ConfigManager } from "./config-manager.js";
import type { ExtensionConversationEventPublisher } from "./conversation-event-service.js";
import { DailyActivityService } from "./daily-activity-service.js";
import type { ExtensionMessageBus } from "./extension-message-bus.js";
import { createHostSchedulerCapability } from "./host-scheduler-capability.js";
import type { OAuthRedirectService } from "./oauth-loopback-service.js";
import { OAuthManager } from "./oauth-manager.js";
import type { ServiceLogger } from "./service-logger.js";

/** Characters of JSON: room for years of records, but not for a runaway loop. */
const INSTALLED_STORAGE_LIMIT = 10_000_000;

export interface ExtensionHostServicesConfig {
  onNotification?: (
    notification: NotificationRequest,
    slotId: string | null,
  ) => void;
  getExtensionSlots: (extensionId: string) => readonly string[];
  openExternal: (url: string) => Promise<void>;
  oauthRedirects: OAuthRedirectService;
  hostData: ExtensionHostDataStore;
  oauthEvents: {
    oauthConnected(extensionId: string): void;
    oauthFailed(extensionId: string, error: string): void;
  };
  storage: ExtensionStorage;
  messageBus: ExtensionMessageBus;
  conversationEvents: ExtensionConversationEventPublisher;
  logger: ServiceLogger;
  signals?: HostSignals;
  timers: HostTimersCapability;
  request: typeof fetch;
  now(): number;
}

/**
 * Owns per-extension host capabilities, config managers, OAuth lifecycles, and
 * daily-activity grants so `ExtensionManager` stays focused on package and
 * registry lifecycle orchestration.
 */
export class ExtensionHostServices {
  private readonly oauthManagers = new Map<string, OAuthManager>();
  private readonly configManagers = new Map<string, ConfigManager>();
  private readonly extensionTimers = new Map<string, () => void>();
  private readonly daily = new DailyActivityService();

  private readonly config: ExtensionHostServicesConfig;

  constructor(config: ExtensionHostServicesConfig) {
    this.config = config;
  }

  async initializePackage(info: ExtensionPackageDescriptor): Promise<void> {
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

  createEnvironment(
    manifest: ExtensionManifest,
    packageInfo: ExtensionPackageDescriptor | undefined,
    builtIn = false,
  ): ExtensionHostEnvironment {
    const extensionId = manifest.id;
    const requested = new Set<ExtensionHostCapability>([
      ...manifest.requiredCapabilities,
      ...manifest.optionalCapabilities,
    ]);
    const capabilities = new Set<ExtensionHostCapability>();

    const grant = <T>(
      capability: ExtensionHostCapability,
      allowed: boolean,
      create: () => T | undefined,
    ): T | undefined => {
      if (!allowed) return undefined;
      const value = create();
      if (value !== undefined) capabilities.add(capability);
      return value;
    };

    const { onNotification } = this.config;

    return {
      capabilities,
      dailyActivity: grant(
        "dailyActivity",
        (builtIn || isFirstPartyId(extensionId)) &&
          requested.has("dailyActivity"),
        () => this.daily.grant(extensionId),
      ),
      lifecycle: grant(
        "lifecycle",
        requested.has("lifecycle"),
        () => this.config.signals?.lifecycle,
      ),
      appWindow: grant(
        "appWindow",
        requested.has("appWindow"),
        () => this.config.signals?.appWindow,
      ),
      power: grant(
        "power",
        requested.has("power"),
        () => this.config.signals?.power,
      ),
      connectivity: grant(
        "connectivity",
        requested.has("connectivity"),
        () => this.config.signals?.connectivity,
      ),
      storage: grant("storage", requested.has("storage"), () =>
        this.config.storage.forExtension(
          extensionId,
          builtIn ? undefined : INSTALLED_STORAGE_LIMIT,
        ),
      ),
      notifications: grant(
        "notifications",
        requested.has("notifications") && Boolean(onNotification),
        () =>
          onNotification
            ? (request: NotificationRequest) =>
                onNotification(
                  request,
                  this.notificationSlot(extensionId, request.slotId),
                )
            : undefined,
      ),
      conversationEvents: grant(
        "conversationEvents",
        requested.has("conversationEvents"),
        () => ({
          publish: (event: ConversationEventInput) =>
            this.config.conversationEvents.publish(extensionId, event),
        }),
      ),
      logger: grant("logger", requested.has("logger"), () =>
        this.createExtensionLogger(extensionId),
      ),
      ipc: grant("ipc", builtIn && requested.has("ipc"), () =>
        this.config.messageBus.forExtension(extensionId),
      ),
      timers: grant("timers", requested.has("timers"), () =>
        this.createScopedTimers(extensionId),
      ),
      scheduler: grant("scheduler", requested.has("scheduler"), () =>
        createHostSchedulerCapability(this.config.timers),
      ),
      oauth: grant(
        "oauth",
        Boolean(packageInfo?.oauth) && requested.has("oauth"),
        () =>
          packageInfo?.oauth
            ? this.getOrCreateOAuthManager(
                extensionId,
                packageInfo.oauth,
                packageInfo.configSchema,
              )
            : undefined,
      ),
      config: grant(
        "config",
        Boolean(packageInfo?.configSchema) && requested.has("config"),
        () =>
          packageInfo?.configSchema
            ? this.getOrCreateConfigManager(
                extensionId,
                packageInfo.configSchema,
              )
            : undefined,
      ),
    };
  }

  isConfigured(descriptor: ExtensionPackageDescriptor): boolean {
    return (
      !descriptor.configSchema ||
      this.configManagers.get(descriptor.extensionId)?.isConfigured() === true
    );
  }

  getConfigValues(extensionId: string): ConfigValues | undefined {
    return this.configManagers.get(extensionId)?.getValues();
  }

  getConfigStatus(extensionId: string) {
    return this.configManagers.get(extensionId)?.getStatus();
  }

  getConfigSchema(extensionId: string): ConfigSchema | null {
    return this.configManagers.get(extensionId)?.getSchema() ?? null;
  }

  async applyConfigValues(
    extensionId: string,
    descriptor: ExtensionPackageDescriptor | undefined,
    values: ConfigValues,
  ): Promise<{ configured: boolean }> {
    const manager = this.configManagers.get(extensionId);
    if (!manager) {
      throw new Error(`No config manager for extension: ${extensionId}`);
    }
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

    return { configured: manager.isConfigured() };
  }

  getOAuthState(extensionId: string) {
    return this.oauthManagers.get(extensionId)?.getState();
  }

  async startOAuthFlow(extensionId: string): Promise<string> {
    const manager = this.oauthManagers.get(extensionId);
    if (!manager) {
      throw new Error(`No OAuth manager for extension: ${extensionId}`);
    }
    return manager.startFlow();
  }

  async disconnectOAuth(extensionId: string): Promise<void> {
    const manager = this.oauthManagers.get(extensionId);
    if (!manager) {
      throw new Error(`No OAuth manager for extension: ${extensionId}`);
    }
    await manager.disconnect();
  }

  releaseRuntime(extensionId: string): void {
    this.extensionTimers.get(extensionId)?.();
    this.extensionTimers.delete(extensionId);
    this.daily.release(extensionId);
  }

  evict(extensionId: string): void {
    this.releaseRuntime(extensionId);
    this.configManagers.get(extensionId)?.destroy();
    this.configManagers.delete(extensionId);
    this.oauthManagers.get(extensionId)?.destroy();
    this.oauthManagers.delete(extensionId);
  }

  destroy(): void {
    for (const dispose of this.extensionTimers.values()) dispose();
    this.extensionTimers.clear();
    for (const manager of this.oauthManagers.values()) manager.destroy();
    for (const manager of this.configManagers.values()) manager.destroy();
    this.oauthManagers.clear();
    this.configManagers.clear();
    this.config.messageBus.clear();
    this.daily.destroy();
  }

  private createScopedTimers(extensionId: string): HostTimersCapability {
    this.extensionTimers.get(extensionId)?.();
    const base = this.config.timers;
    const handles = new Map<unknown, "timeout" | "interval">();
    const clearHandle = (handle: unknown): void => {
      const kind = handles.get(handle);
      if (!kind) return;
      handles.delete(handle);
      if (kind === "interval") base.clearInterval(handle);
      else base.clearTimeout(handle);
    };
    const scoped: HostTimersCapability = {
      onResume: base.onResume,
      setTimeout(callback, delayMs) {
        const handle = base.setTimeout(() => {
          handles.delete(handle);
          callback();
        }, delayMs);
        handles.set(handle, "timeout");
        return handle;
      },
      clearTimeout: clearHandle,
      setInterval(callback, intervalMs) {
        const handle = base.setInterval(callback, intervalMs);
        handles.set(handle, "interval");
        return handle;
      },
      clearInterval: clearHandle,
    };
    this.extensionTimers.set(extensionId, () => {
      for (const [handle, kind] of handles) {
        if (kind === "interval") base.clearInterval(handle);
        else base.clearTimeout(handle);
      }
      handles.clear();
    });
    return scoped;
  }

  /** An extension can only point a notification at one of its own cards. */
  private notificationSlot(
    extensionId: string,
    requested?: string,
  ): string | null {
    const slots = this.config.getExtensionSlots(extensionId);
    if (requested !== undefined)
      return slots.includes(requested) ? requested : null;
    return slots.length === 1 ? (slots[0] ?? null) : null;
  }

  private createExtensionLogger(extensionId: string): ServiceLogger {
    return {
      debug: (message: string, metadata?: Record<string, unknown>) =>
        this.config.logger.debug(`[${extensionId}]`, message, metadata),
      info: (message: string, metadata?: Record<string, unknown>) =>
        this.config.logger.info(`[${extensionId}]`, message, metadata),
      warn: (message: string, metadata?: Record<string, unknown>) =>
        this.config.logger.warn(`[${extensionId}]`, message, metadata),
      error: (message: string, metadata?: Record<string, unknown>) =>
        this.config.logger.error(`[${extensionId}]`, message, metadata),
    };
  }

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
        connected: () => this.config.oauthEvents.oauthConnected(extensionId),
        failed: (error) =>
          this.config.oauthEvents.oauthFailed(extensionId, error),
      },
      fetch: this.config.request,
      logger: this.config.logger,
      timers: this.config.timers,
      now: this.config.now,
    });

    this.oauthManagers.set(extensionId, manager);
    return manager;
  }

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
}
