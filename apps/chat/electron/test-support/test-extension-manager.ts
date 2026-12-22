import { createHostContext } from "@vokality/ragdoll-extensions";
import { RETIRED_BUILT_IN_IDS } from "../built-in-extensions.js";
import { ExtensionStorage } from "../infrastructure/extension-storage.js";
import { ExtensionMessageBus } from "../services/extension-message-bus.js";
import {
  ExtensionManager,
  type ExtensionManagerConfig,
  type ExtensionManagerEventSink,
} from "../services/extension-manager.js";
import { createHostSchedulerCapability } from "../services/host-scheduler-capability.js";
import { createHostTimersCapability } from "../services/host-timers-capability.js";

const noOpEvents: ExtensionManagerEventSink = {
  slotStateChanged: () => undefined,
  slotsChanged: () => undefined,
  viewsChanged: () => undefined,
  oauthConnected: () => undefined,
  oauthFailed: () => undefined,
};

/** A manager with no packages, no network and no saved data by default. */
export function createTestExtensionManager({
  events,
  ...overrides
}: Partial<Omit<ExtensionManagerConfig, "events">> & {
  events?: Partial<ExtensionManagerEventSink>;
} = {}): ExtensionManager {
  return new ExtensionManager({
    retiredExtensionIds: RETIRED_BUILT_IN_IDS,
    packageRoots: [],
    builtInExtensions: [],
    fileSystem: {
      readFile: async () => "",
      readDirectory: async () => [],
      pathExists: async () => false,
    },
    storage: new ExtensionStorage("/tmp/ragdoll-extension-manager-test"),
    messageBus: new ExtensionMessageBus(() => undefined),
    conversationEvents: { publish: async () => ({ eventId: "event-id" }) },
    logger: {
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    },
    signals: createHostContext(console.error).signals,
    timers: createHostTimersCapability(),
    scheduler: createHostSchedulerCapability(createHostTimersCapability()),
    request: fetch,
    now: Date.now,
    hostData: {
      loadConfig: async () => null,
      saveConfig: async () => undefined,
      loadOAuthTokens: async () => null,
      saveOAuthTokens: async () => undefined,
      clearOAuthTokens: async () => undefined,
    },
    oauthRedirects: {
      createSession: async () => {
        throw new Error("OAuth redirect was not expected");
      },
      destroy: () => undefined,
    },
    disabledExtensions: [],
    openExternal: async () => {},
    ...overrides,
    events: { ...noOpEvents, ...events },
  });
}
