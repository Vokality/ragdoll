import type {
  AppApproval,
  AppContext,
  AppToolCall,
  ConversationAppState,
} from "../../shared/conversation-app";
import type { ElectronAPI } from "../../shared/ipc";
import { OnScreenStore } from "./on-screen-store";

type ConversationAppGateway = Pick<
  ElectronAPI,
  | "openConversationApp"
  | "callAppTool"
  | "readAppResource"
  | "updateAppContext"
  | "onConnectionsChanged"
  | "openExternal"
>;

/** Apps in the conversation. Each one loads while it is on screen. */
export class ConversationAppClient {
  private readonly apps: OnScreenStore<ConversationAppState>;

  private readonly gateway: ConversationAppGateway;

  constructor(gateway: ConversationAppGateway) {
    this.gateway = gateway;
    this.apps = new OnScreenStore({
      initial: { status: "waiting" },
      load: (id) => this.open(id),
      listen: () => gateway.onConnectionsChanged(() => this.apps.reload()),
      // Recheck every on-screen app when connections change so disconnected or
      // removed servers tear down mounted iframes, without restarting an app
      // whose connection is still serving the same origin.
      shouldReload: () => true,
      canReplace: (current, next) =>
        !(
          current.status === "ready" &&
          next.status === "ready" &&
          current.app.origin === next.app.origin
        ),
    });
  }

  getSnapshot(id: string): ConversationAppState {
    return this.apps.get(id);
  }

  subscribe(id: string, listener: () => void): () => void {
    return this.apps.subscribe(id, listener);
  }

  /** Keeps the reason on screen until the app opens or fails again. */
  retry(id: string): Promise<void> {
    return this.apps.load(id);
  }

  callTool(id: string, call: AppToolCall, approval?: AppApproval) {
    return this.gateway.callAppTool(id, call, approval);
  }

  readResource(id: string, uri: string) {
    return this.gateway.readAppResource(id, uri);
  }

  updateContext(id: string, context: AppContext): Promise<void> {
    return this.gateway.updateAppContext(id, context);
  }

  async openLink(url: string): Promise<void> {
    const result = await this.gateway.openExternal(url);
    if (!result.success) throw new Error(result.error);
  }

  private async open(id: string): Promise<ConversationAppState> {
    try {
      return await this.gateway.openConversationApp(id);
    } catch (error) {
      return {
        status: "unavailable",
        reason: error instanceof Error ? error.message : String(error),
        canRetry: true,
      };
    }
  }
}
