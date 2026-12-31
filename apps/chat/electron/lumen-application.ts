import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { installMarketplaceDefaults } from "./services/marketplace-defaults.js";
import { ExtensionCatalog } from "./services/extension-catalog.js";
import { HostContextService } from "./services/host-context-service.js";
import {
  observeDevice,
  sampleDevice,
  readPreferences,
} from "./infrastructure/device-observations.js";
import { ProviderAgentFactory } from "./services/provider-agent-factory.js";
import { UserProfileService } from "./services/user-profile-service.js";
import { ExperienceService } from "./services/experience-service.js";
import { PersonalAgent } from "./services/personal-agent.js";
import { MemorySummaryService } from "./services/memory-summary-service.js";
import { ConnectionService } from "./services/connection-service.js";
import { ToolActivityService } from "./services/tool-activity-service.js";
import { ConnectionToolService } from "./services/connection-tool-service.js";
import { SdkMcpConnectionFactory } from "./services/mcp-connection-client.js";
import { ConnectionCredentialRepository } from "./infrastructure/connection-credential-repository.js";
import { createModelProviders } from "./services/provider-catalog.js";
import { WebToolService } from "./services/web-tool-service.js";
import { ToolHistoryService } from "./services/tool-history-service.js";
import { ExtensionCardService } from "./services/extension-card-service.js";
import { getAppOrigin, serveAppDocuments } from "./app-documents.js";
import { serveWindowPage } from "./window-page.js";
import { createEncryptionService } from "./infrastructure/encryption-service.js";
import { ConversationAppService } from "./services/conversation-app-service.js";
import {
  ATTACHMENTS_FOLDER,
  AttachmentRepository,
} from "./infrastructure/attachment-repository.js";
import { AttachmentService } from "./services/attachment-service.js";
import { MessageMaterialService } from "./services/message-material-service.js";
import { ReferenceService } from "./services/reference-service.js";
import { LiveContextService } from "./services/live-context-service.js";
import { ScheduledActionService } from "./services/scheduled-action-service.js";
import { ScheduledActionToolService } from "./services/scheduled-action-tool-service.js";
import { AppToolService } from "./services/app-tool-service.js";
import { app, Notification, ipcMain, safeStorage, shell } from "electron";
import { mkdir } from "node:fs/promises";
import {
  BUILT_IN_EXTENSIONS,
  RETIRED_BUILT_IN_IDS,
} from "./built-in-extensions.js";
import type { MainProcessConfig } from "./main-process-config.js";
import { createExtensionPackageFileSystem } from "./infrastructure/extension-package-file-system.js";
import { ExtensionStorage } from "./infrastructure/extension-storage.js";
import { createStorageRepository } from "./infrastructure/storage-repository.js";
import type { StorageRepository } from "./infrastructure/storage-repository.js";
import { InstalledExtensionRepository } from "./infrastructure/installed-extension-repository.js";
import { ExtensionHostDataRepository } from "./infrastructure/extension-host-data-repository.js";
import { registerIpc } from "./ipc/register-ipc.js";
import { ApiKeyService } from "./services/api-key-service.js";
import { ChatApplicationService } from "./services/chat-application-service.js";
import { isScheduledRun } from "./domain/conversation.js";
import { ConversationEventService } from "./services/conversation-event-service.js";
import { ExtensionInstaller } from "./services/extension-installer.js";
import { ExtensionArchiveService } from "./services/extension-archive-service.js";
import { ExtensionManager } from "./services/extension-manager.js";
import { ExtensionSandbox } from "./extension-isolation/extension-sandbox.js";
import { ExtensionMessageBus } from "./services/extension-message-bus.js";
import { ExtensionOperationsService } from "./services/extension-operations-service.js";
import { ExternalNavigationService } from "./services/external-navigation-service.js";
import { GitHubReleaseService } from "./services/github-release-service.js";
import { createHostTimersCapability } from "./services/host-timers-capability.js";
import { OAuthLoopbackService } from "./services/oauth-loopback-service.js";
import { RendererEventService } from "./services/renderer-event-service.js";
import { WindowService } from "./services/window-service.js";
import { ConversationViewService } from "./services/conversation-view-service.js";
import { NotificationService } from "./services/notification-service.js";
import type { AppUpdateService } from "./services/app-update-service.js";
import { prepareStorage } from "./services/storage-recovery.js";
import {
  askAboutUnreadableStorage,
  askAboutWindow,
  confirmStdioLaunch,
} from "./system-dialogs.js";

/** How long the first window waits, so that its cards are usually in place. */
const EXTENSION_START_MS = 1_000;

export class LumenApplication {
  private readonly rendererEvents = new RendererEventService();
  private readonly activity = new ToolActivityService((activity) =>
    this.rendererEvents.toolActivityChanged(activity),
  );
  private readonly navigation = new ExternalNavigationService((url) =>
    shell.openExternal(url),
  );
  private readonly storage: StorageRepository;
  private readonly installed: InstalledExtensionRepository;
  private readonly sandbox;
  private readonly extensions;
  private readonly profile;
  private readonly experience;
  private readonly cards;
  private readonly views;
  private readonly apps;
  private stopServingApps: () => void = () => {};
  private stopServingWindow: () => void = () => {};
  private readonly liveContext;
  private readonly attachments;
  private readonly references;
  private readonly materials;
  private readonly connections;
  private readonly windows;
  private readonly oauthRedirects;
  private readonly apiKeys;
  private readonly scheduledActions;
  private readonly notifications;
  private readonly memorySummary;
  private readonly chat;
  private readonly conversationEvents;
  private readonly hostContext: HostContextService;
  private readonly stopObserving: () => void;
  private readonly messageBus: ExtensionMessageBus;
  private readonly timers;
  private readonly unsubscribeConversationEvents: () => void;
  private disposeIpc: (() => Promise<void>) | null = null;

  private readonly config: MainProcessConfig;

  private constructor(
    config: MainProcessConfig,
    storage: StorageRepository,
    disabledExtensions: string[],
  ) {
    this.config = config;
    this.storage = storage;
    this.conversationEvents = new ConversationEventService(storage, {
      createId: () => globalThis.crypto.randomUUID(),
      now: Date.now,
    });
    this.profile = new UserProfileService(storage, () =>
      this.rendererEvents.experienceChanged(),
    );
    this.experience = new ExperienceService(
      storage,
      () => this.chat.schedulePendingEventTurns(),
      () => this.rendererEvents.experienceChanged(),
      (reaction) => this.rendererEvents.characterReaction(reaction),
      Date.now,
      () => this.hostContext.backgroundReady(),
    );
    this.hostContext = new HostContextService(
      sampleDevice,
      readPreferences,
      (value) => this.rendererEvents.presentationChanged(value),
      (focused) => {
        if (focused) void this.experience.focus().catch(console.error);
        else this.experience.blur();
      },
      () => {
        this.connections.resumeDeferredConnections();
        void this.chat.schedulePendingEventTurns();
      },
    );
    this.timers = createHostTimersCapability(
      (error) => console.error("A timer failed", error),
      (listener) =>
        this.hostContext.signals.lifecycle.subscribe((current, previous) => {
          if (current.wakeSequence !== previous.wakeSequence) listener();
        }),
    );
    const timers = this.timers;
    this.oauthRedirects = new OAuthLoopbackService(
      config.oauth.callbackTimeoutMs,
      timers,
    );
    const encryption = createEncryptionService(safeStorage);
    const connectionCredentials = new ConnectionCredentialRepository(
      storage,
      encryption,
    );
    this.connections = new ConnectionService(
      storage,
      connectionCredentials,
      new SdkMcpConnectionFactory(
        connectionCredentials,
        this.oauthRedirects,
        async (url) => {
          const result = await this.navigation.open(url, {
            allowLoopbackHttp: true,
          });
          if (!result.success) throw new Error(result.error);
        },
        confirmStdioLaunch,
      ),
      () => this.rendererEvents.connectionsChanged(),
      this.hostContext.backgroundReady,
    );
    this.messageBus = new ExtensionMessageBus(
      (name, args) => this.rendererEvents.functionCall(name, args),
      (error) => console.error("An extension message listener failed", error),
    );
    const messageBus = this.messageBus;
    this.notifications = new NotificationService(
      (options) => new Notification(options),
      (slotId) => this.openCard(slotId),
      (error) => console.error("Notification failed", error),
      (blocked) => this.rendererEvents.notificationsBlockedChanged(blocked),
    );
    this.scheduledActions = new ScheduledActionService(
      storage,
      {
        timers,
        lifecycle: this.hostContext.signals.lifecycle,
        logger: console,
      },
      {
        startTurns: () => this.chat.schedulePendingEventTurns(),
        changed: () => this.rendererEvents.scheduledActionsChanged(),
        notify: Notification.isSupported()
          ? (request) => this.notifications.show(request, null)
          : undefined,
        createId: () => globalThis.crypto.randomUUID(),
      },
    );
    this.installed = new InstalledExtensionRepository(
      config.extensionsRegistryPath,
      config.userExtensionsPath,
    );
    this.sandbox = new ExtensionSandbox({
      pagePath: config.extensionPagePath,
      preloadPath: config.extensionPreloadPath,
      reportError: (message) => console.warn("[extension]", message),
    });
    this.extensions = new ExtensionManager({
      verifyFirstParty: (id, version) =>
        this.installed.isFirstParty(id, version),
      retiredExtensionIds: RETIRED_BUILT_IN_IDS,
      packageRoots: [{ path: config.userExtensionsPath, layout: "installed" }],
      builtInExtensions: BUILT_IN_EXTENSIONS,
      fileSystem: createExtensionPackageFileSystem(),
      startProcess: this.sandbox.start,
      storage: new ExtensionStorage(config.userExtensionsPath),
      messageBus,
      conversationEvents: this.conversationEvents,
      logger: console,
      signals: this.hostContext.signals,
      timers,
      request: fetch,
      now: Date.now,
      hostData: new ExtensionHostDataRepository(storage, encryption),
      oauthRedirects: this.oauthRedirects,
      disabledExtensions,
      openExternal: async (url) => {
        const result = await this.navigation.open(url);
        if (!result.success) throw new Error(result.error);
      },
      events: {
        slotStateChanged: (event) => {
          this.rendererEvents.slotStateChanged(event);
          this.cards.slotChanged(event);
        },
        slotsChanged: () => {
          this.rendererEvents.slotsChanged();
          this.cards.reconcile();
        },
        viewsChanged: (extensionId) => this.views.extensionChanged(extensionId),
        stoppedExtensionChanged: (name) =>
          this.rendererEvents.stoppedExtensionChanged(name),
        oauthConnected: (extensionId) => {
          this.rendererEvents.oauthConnected({ extensionId });
          this.windows.focus();
        },
        oauthFailed: (extensionId, error) =>
          this.rendererEvents.oauthFailed({ extensionId, error }),
      },
      onNotification: Notification.isSupported()
        ? (request, slotId) => this.notifications.show(request, slotId)
        : undefined,
    });
    this.cards = new ExtensionCardService(this.extensions, (slotId) =>
      this.rendererEvents.activeCardChanged(slotId),
    );
    this.apps = new ConversationAppService(
      storage,
      this.connections,
      getAppOrigin,
      console,
    );
    this.liveContext = new LiveContextService(
      this.extensions,
      this.cards,
      this.apps,
      console,
    );
    this.views = new ConversationViewService(
      storage,
      this.extensions,
      (change) => this.rendererEvents.conversationViewChanged(change),
      console,
    );
    this.windows = new WindowService(
      config,
      this.navigation,
      this.rendererEvents,
      (value) => this.hostContext.windowChanged(value),
      askAboutWindow,
    );
    this.apiKeys = new ApiKeyService(
      this.storage,
      encryption,
      createModelProviders(),
    );
    this.attachments = new AttachmentService(
      new AttachmentRepository(join(config.userDataPath, ATTACHMENTS_FOLDER)),
    );
    this.references = new ReferenceService(this.extensions, console);
    this.materials = new MessageMaterialService(
      this.attachments,
      this.references,
    );
    this.memorySummary = new MemorySummaryService(this.profile);
    this.chat = new ChatApplicationService(
      this.storage,
      this.materials,
      new ProviderAgentFactory(
        this.apiKeys,
        this.config.chat,
        ({ config, sessions, webSearch }) =>
          new PersonalAgent(
            storage,
            this.profile,
            this.memorySummary,
            this.experience,
            new ConnectionToolService(
              new WebToolService(
                new ScheduledActionToolService(
                  new AppToolService(this.extensions, this.cards),
                  this.scheduledActions,
                ),
                webSearch,
              ),
              this.connections,
            ),
            config,
            sessions,
            new ToolHistoryService(this.storage),
            this.attachments,
            this.liveContext,
            this.activity,
          ),
      ),
      (conversation) => {
        this.views.retain(conversation);
        this.apps.retain(conversation);
        this.rendererEvents.conversationChanged(conversation);
      },
      (error, failure) => {
        console.error("Failed to process event turn", error);
        this.experience.finished(
          false,
          failure && isScheduledRun(failure.event)
            ? this.scheduledActions.failed(failure.event, failure.dropped)
            : "Lumen couldn’t finish its check-in. Check your API key or connection.",
        );
      },
      this.hostContext.backgroundReady,
      this.scheduledActions,
    );
    this.stopObserving = observeDevice(this.hostContext);
    this.unsubscribeConversationEvents = this.conversationEvents.onTurnQueued(
      () => void this.chat.schedulePendingEventTurns(),
    );
  }

  /** Resolves to null when the user quits instead of starting without data. */
  static async create(
    config: MainProcessConfig,
    updates?: AppUpdateService,
  ): Promise<LumenApplication | null> {
    const storage = createStorageRepository(config.userDataPath);
    if (!(await prepareStorage(storage, askAboutUnreadableStorage)))
      return null;
    const disabledExtensions = (await storage.read()).settings
      .disabledExtensions;
    const application = new LumenApplication(
      config,
      storage,
      disabledExtensions,
    );
    try {
      await application.initialize(updates);
    } catch (error) {
      try {
        await application.destroy();
      } catch (cleanupError) {
        throw new AggregateError(
          [error, cleanupError],
          "Application startup and cleanup failed",
        );
      }
      throw error;
    }
    return application;
  }

  async createWindow(): Promise<void> {
    await this.windows.create();
  }

  hasWindow(): boolean {
    return this.windows.hasWindow();
  }

  focusWindow(): void {
    this.windows.focus();
  }

  /** Bring Lumen forward, on a card when one is still available. */
  private async openCard(slotId: string | null): Promise<void> {
    await this.windows.create();
    this.windows.focus();
    if (slotId && this.cards.list().some((card) => card.slotId === slotId))
      this.cards.select(slotId);
  }

  async destroy(): Promise<void> {
    const pendingIpc = this.disposeIpc?.();
    this.disposeIpc = null;
    this.stopObserving();
    this.unsubscribeConversationEvents();
    this.scheduledActions.destroy();
    this.oauthRedirects.destroy();
    await Promise.all([
      this.chat.destroy(),
      this.memorySummary.destroy(),
      this.connections.destroy(),
      pendingIpc,
    ]);
    this.stopServingApps();
    this.stopServingWindow();
    this.views.destroy();
    await this.extensions.destroy();
    this.sandbox.destroy();
    this.timers.dispose();
  }

  private async initialize(updates?: AppUpdateService): Promise<void> {
    await mkdir(this.config.userExtensionsPath, { recursive: true });
    const installerConfig = {
      extensionsPath: this.config.userExtensionsPath,
      repository: this.installed,
      catalog: new ExtensionCatalog(app.getVersion(), fetch),
      releases: new GitHubReleaseService(fetch),
      archives: new ExtensionArchiveService(fetch),
      reservedExtensionIds: [
        ...RETIRED_BUILT_IN_IDS,
        ...BUILT_IN_EXTENSIONS.map(({ descriptor }) => descriptor.extensionId),
      ],
      createId: () => globalThis.crypto.randomUUID(),
      now: Date.now,
      logger: console,
    };
    const installer = new ExtensionInstaller(installerConfig);
    try {
      await installer.recoverInterrupted();
      await installMarketplaceDefaults(
        installerConfig,
        join(app.getAppPath(), "assets", "marketplace"),
        app.getVersion(),
      );
    } catch (error) {
      console.error(
        "Could not prepare marketplace extensions. Existing installations are unchanged.",
        error,
      );
    }
    try {
      await this.materials.retain((await this.storage.read()).conversation);
    } catch (error) {
      console.error("Could not remove unused attachments", error);
    }
    this.stopServingApps = serveAppDocuments((id) => this.apps.getDocument(id));
    this.stopServingWindow = serveWindowPage(this.config.rendererPath);
    // The chat works without extensions, and one that is slow to start must not
    // keep the window closed. Its card appears when it is ready.
    const extensionsReady = this.extensions
      .initialize()
      .catch((error: unknown) =>
        console.error("Could not load extensions", error),
      );
    this.chat.holdUntil(extensionsReady);
    await Promise.race([extensionsReady, wait(EXTENSION_START_MS)]);
    await this.connections.initialize();
    await this.scheduledActions.start();
    void this.chat.schedulePendingEventTurns();

    const extensionOperations = new ExtensionOperationsService(
      this.extensions,
      installer,
      this.storage,
    );
    this.disposeIpc = registerIpc(
      ipcMain,
      {
        hostContext: this.hostContext,
        updates,
        profile: this.profile,
        experience: this.experience,
        activity: this.activity,
        connections: this.connections,
        scheduledActions: this.scheduledActions,
        notifications: this.notifications,
        apiKeys: this.apiKeys,
        chat: this.chat,
        views: this.views,
        apps: this.apps,
        attachments: this.attachments,
        references: this.references,
        extensions: this.extensions,
        cards: this.cards,
        extensionOperations,
        navigation: this.navigation,
        storage: this.storage,
        messageBus: this.messageBus,
      },
      (event) => this.windows.authorizeIpc(event),
    );
    updates?.start(this.timers, (state) =>
      this.rendererEvents.appUpdateChanged(state),
    );
  }
}
