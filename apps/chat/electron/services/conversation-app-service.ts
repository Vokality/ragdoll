import { z } from "zod";
import type { ConnectionInfo } from "../../shared/connections.js";
import type {
  AppApproval,
  AppContext,
  AppToolCall,
  AppToolOutcome,
  ConversationAppState,
} from "../../shared/conversation-app.js";
import type { ConversationItem } from "../../shared/conversation.js";
import {
  isConversationView,
  type ConversationView,
  type ConversationViewSource,
} from "../domain/conversation.js";
import type { LiveContextSource } from "../domain/live-context.js";
import type { StorageRepository } from "../infrastructure/storage-repository.js";
import type { ConnectionService } from "./connection-service.js";
import { readAppDocument, type AppDocument } from "./mcp-app.js";
import type { ServiceLogger } from "./service-logger.js";

type AppSource = Extract<ConversationViewSource, { type: "app" }>;
type AppView = ConversationView & { source: AppSource };

function isAppView(view: ConversationView): view is AppView {
  return view.source.type === "app";
}

function whileDisconnected({
  enabled,
  name,
  status,
}: ConnectionInfo): ConversationAppState | null {
  if (enabled && status === "connected") return null;
  if (status === "connecting") return { status: "waiting" };
  return {
    status: "unavailable",
    reason: `${name} isn’t connected. Connect it in Settings to use this again.`,
    canRetry: false,
  };
}

/** Runs the apps that connections place in the conversation. */
export class ConversationAppService {
  private readonly documents = new Map<string, AppDocument>();
  private readonly contexts = new Map<string, LiveContextSource>();

  private readonly storage: StorageRepository;
  private readonly connections: Pick<
    ConnectionService,
    | "list"
    | "getTool"
    | "readResource"
    | "reviewCall"
    | "allowTool"
    | "restore"
    | "call"
  >;
  private readonly getOrigin: (viewId: string) => string;
  private readonly logger: ServiceLogger;

  constructor(
    storage: StorageRepository,
    connections: Pick<
      ConnectionService,
      | "list"
      | "getTool"
      | "readResource"
      | "reviewCall"
      | "allowTool"
      | "restore"
      | "call"
    >,
    getOrigin: (viewId: string) => string,
    logger: ServiceLogger,
  ) {
    this.storage = storage;
    this.connections = connections;
    this.getOrigin = getOrigin;
    this.logger = logger;
  }

  /** Fetch the app from its server. Its page is kept only while Lumen runs. */
  async open(id: string): Promise<ConversationAppState> {
    try {
      const { source } = await this.require(id);
      const connection = this.connections
        .list()
        .find((candidate) => candidate.id === source.connectionId);
      if (!connection)
        return {
          status: "unavailable",
          reason: "The connection it came from was removed.",
          canRetry: false,
        };
      const disconnected = whileDisconnected(connection);
      if (disconnected) return disconnected;
      const tool = this.connections.getTool(connection.id, source.toolName);
      if (!tool) {
        return {
          status: "unavailable",
          reason: "The tool that opened this app is no longer available.",
          canRetry: false,
        };
      }
      const document =
        this.documents.get(id) ??
        readAppDocument(
          source.resourceUri,
          await this.connections.readResource(
            connection.id,
            source.resourceUri,
          ),
        );
      this.documents.set(id, document);
      return {
        status: "ready",
        app: {
          origin: this.getOrigin(id),
          connectionName: connection.name,
          tool: z.json().parse(tool),
          arguments: source.arguments,
          result: source.result,
          prefersBorder: document.prefersBorder,
        },
      };
    } catch (error) {
      this.logger.warn(`Could not open conversation app '${id}'`, error);
      return {
        status: "unavailable",
        reason: "It couldn’t be loaded from its server.",
        canRetry: true,
      };
    }
  }

  getDocument(id: string): AppDocument | undefined {
    return this.documents.get(id);
  }

  /** An app can use its own server's tools, with the approvals chat needs. */
  async callTool(
    id: string,
    call: AppToolCall,
    approval?: AppApproval,
  ): Promise<AppToolOutcome> {
    try {
      const { connectionId } = (await this.require(id)).source;
      await this.connections.restore(connectionId);
      const review = this.connections.reviewCall(
        connectionId,
        call.name,
        call.arguments,
        "app",
      );
      if (review.approval && !approval)
        return { status: "approval-required", request: review.approval };
      if (review.approval && approval === "always")
        await this.connections.allowTool(connectionId, call.name);
      const result = await this.connections.call(
        connectionId,
        call.name,
        call.arguments,
      );
      return { status: "completed", result: z.json().parse(result) };
    } catch (error) {
      return {
        status: "failed",
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async readResource(id: string, uri: string) {
    if (!uri.startsWith("ui://")) {
      throw new Error("Apps may only read ui:// resources");
    }
    const { connectionId } = (await this.require(id)).source;
    await this.connections.restore(connectionId);
    return z
      .json()
      .parse(await this.connections.readResource(connectionId, uri));
  }

  /** Each update replaces what the app said before. */
  async updateContext(id: string, context: AppContext): Promise<void> {
    const { label } = await this.require(id);
    if (!this.documents.has(id)) return;
    this.contexts.set(id, {
      label: `App in the conversation: ${label}`,
      json: JSON.stringify(context),
    });
  }

  getContexts(): LiveContextSource[] {
    return [...this.contexts.values()];
  }

  /** Forget apps the conversation no longer shows. */
  retain(items: readonly ConversationItem[]): void {
    const shown = new Set(items.map(({ id }) => id));
    for (const kept of [this.documents, this.contexts])
      for (const id of kept.keys()) if (!shown.has(id)) kept.delete(id);
  }

  private async require(id: string): Promise<AppView> {
    const { conversation } = await this.storage.read();
    const view = conversation
      .filter(isConversationView)
      .find((candidate) => candidate.id === id);
    if (!view || !isAppView(view))
      throw new Error("This app is no longer in the conversation");
    return view;
  }
}
