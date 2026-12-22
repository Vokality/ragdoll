import {
  connectionSaveSchema,
  isLoopbackHost,
  type ConnectionInfo,
  type ConnectionSave,
  type ConnectionRecord,
} from "../../shared/connections.js";
import type { OperationResult } from "../../shared/operation.js";
import { randomUUID } from "node:crypto";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import {
  ErrorCode,
  McpError,
  type Tool,
  type CallToolResult,
  type ReadResourceResult,
} from "@modelcontextprotocol/sdk/types.js";
import type { ApprovalRequest } from "../../shared/tool-input.js";
import { approvalDetails, readableLabel } from "../domain/approval-details.js";
import { isVisibleTo, type ToolCaller } from "./mcp-app.js";
import type { StorageRepository } from "../infrastructure/storage-repository.js";
import type { ConnectionCredentialRepository } from "../infrastructure/connection-credential-repository.js";
import {
  ConnectionToolInputError,
  type ConnectionCallOptions,
  type McpConnectionClient,
  type McpConnectionFactory,
} from "./mcp-connection-client.js";
import {
  ConnectionAuthorizationRequired,
  ConnectionOAuthError,
} from "./connection-oauth-provider.js";

export interface ConnectionCallReview {
  tool: Tool;
  toolTitle: string;
  /** What to ask the user first, or null when the call can run now. */
  approval: ApprovalRequest | null;
}

interface RuntimeConnection {
  info: Omit<ConnectionInfo, "allowedToolTitles">;
  controller?: AbortController;
  client?: McpConnectionClient;
  pending?: Promise<OperationResult>;
}

/** A tool's own title, or its name in words when it has none. */
function toolTitle({ name, title, annotations }: Tool): string {
  return title?.trim() || annotations?.title?.trim() || readableLabel(name);
}

function connectionInfo({ info, client }: RuntimeConnection): ConnectionInfo {
  const allowedToolTitles = info.allowedTools.map((name) => {
    const tool = client?.tools.find((candidate) => candidate.name === name);
    return tool ? toolTitle(tool) : readableLabel(name);
  });
  return structuredClone({ ...info, allowedToolTitles });
}

/** Owns configuration, actual connectivity, and whether the agent may use a connection. */
export class ConnectionService {
  private readonly entries = new Map<string, RuntimeConnection>();
  private mutations: Promise<unknown> = Promise.resolve();
  private stopped = false;
  constructor(
    private readonly storage: StorageRepository,
    private readonly credentials: ConnectionCredentialRepository,
    private readonly factory: McpConnectionFactory,
    private readonly changed: () => void,
    private readonly backgroundReady: () => boolean = () => true,
  ) {}

  async initialize(): Promise<void> {
    for (const record of (await this.storage.read()).connections) {
      this.entries.set(record.id, {
        info: { ...record, status: "disconnected", toolCount: 0 },
      });
    }
    // Network/provider outages must not block app startup. Connected is set only after MCP initialization and tool discovery.
    this.resumeDeferredConnections();
  }

  resumeDeferredConnections() {
    for (const { info } of this.entries.values()) {
      if (
        info.enabled &&
        info.status === "disconnected" &&
        (this.backgroundReady() ||
          isLoopbackHost(new URL(info.serverUrl).hostname))
      ) {
        void this.connect(info.id, false).catch(console.error);
      }
    }
  }
  list(): ConnectionInfo[] {
    return [...this.entries.values()].map(connectionInfo);
  }
  async save(input: ConnectionSave): Promise<ConnectionInfo> {
    const saved = await this.mutate(async () => {
      const {
        id: requestedId,
        bearerToken,
        ...config
      } = connectionSaveSchema.parse(input);
      const id = requestedId ?? randomUUID();
      const existing = requestedId ? this.require(id) : undefined;
      if (existing) {
        // Editing an endpoint breaks the association with its registry listing.
        if (
          existing.info.serverUrl === config.serverUrl &&
          existing.info.origin
        )
          config.origin = existing.info.origin;
        else delete config.origin;
      }
      const changedAuth =
        !!existing &&
        (existing.info.serverUrl !== config.serverUrl ||
          JSON.stringify(existing.info.authentication) !==
            JSON.stringify(config.authentication));
      const encrypted = bearerToken
        ? this.credentials.seal({ bearerToken })
        : undefined;
      if (existing) {
        await this.stop(existing);
        this.changed();
      }
      const record: ConnectionRecord = {
        ...config,
        id,
        enabled: changedAuth ? false : (existing?.info.enabled ?? false),
        // Approvals belong to the server and account they were given for.
        allowedTools: changedAuth ? [] : (existing?.info.allowedTools ?? []),
      };
      await this.storage.update((draft) => {
        draft.connections = [
          ...draft.connections.filter((connection) => connection.id !== id),
          record,
        ];
        if (changedAuth) delete draft.connectionCredentials[id];
        if (encrypted !== undefined)
          draft.connectionCredentials[id] = encrypted;
      });
      const entry: RuntimeConnection = {
        info: { ...record, status: "disconnected", toolCount: 0 },
      };
      this.entries.set(id, entry);
      this.changed();
      return connectionInfo(entry);
    });
    // Editing stops the running client. An enabled connection has to come
    // back, or the agent silently loses its tools until the next launch.
    if (saved.enabled) void this.connect(saved.id, false);
    return saved;
  }
  async connect(id: string, interactive = true): Promise<OperationResult> {
    await this.mutations;
    if (this.stopped)
      return { success: false, error: "Connections service is stopped" };
    const entry = this.entries.get(id);
    if (!entry || (!interactive && !entry.info.enabled))
      return { success: false, error: "Connection is unavailable" };
    if (entry.pending) return entry.pending;
    if (entry.client) return { success: true };
    const controller = new AbortController();
    entry.controller = controller;
    entry.info = {
      ...entry.info,
      status: "connecting",
      toolCount: 0,
      error: undefined,
    };
    this.changed();
    const work = async (): Promise<OperationResult> => {
      try {
        const client = await this.factory.connect(
          entry.info,
          interactive,
          controller.signal,
        );
        if (controller.signal.aborted) {
          await client.close();
          controller.signal.throwIfAborted();
        }
        entry.client = client;
        entry.info = {
          ...entry.info,
          status: "connected",
          toolCount: client.tools.filter((tool) => isVisibleTo(tool, "model"))
            .length,
        };
        return { success: true };
      } catch (error) {
        const needsAuth =
          error instanceof ConnectionAuthorizationRequired ||
          error instanceof UnauthorizedError;
        const message = controller.signal.aborted
          ? "Connection cancelled"
          : needsAuth
            ? "Sign in or update credentials to connect"
            : error instanceof ConnectionOAuthError
              ? error.message
              : "Could not connect. Check the server URL, provider configuration, and network, then retry.";
        entry.info = {
          ...entry.info,
          status: controller.signal.aborted
            ? "disconnected"
            : needsAuth
              ? "needs_auth"
              : "error",
          toolCount: 0,
          error: controller.signal.aborted ? undefined : message,
        };
        return { success: false, error: message };
      } finally {
        entry.pending = undefined;
        this.changed();
      }
    };
    entry.pending = Promise.resolve().then(work);
    return entry.pending;
  }
  async setEnabled(id: string, enabled: boolean): Promise<OperationResult> {
    await this.mutate(async () => {
      const entry = this.require(id);
      await this.storage.update((draft) => {
        const record = draft.connections.find(
          (connection) => connection.id === id,
        );
        if (!record) throw new Error("Connection no longer exists");
        record.enabled = enabled;
      });
      entry.info.enabled = enabled;
      if (!enabled) await this.stop(entry);
      this.changed();
    });
    return enabled ? this.connect(id, false) : { success: true };
  }
  async disconnect(id: string): Promise<OperationResult> {
    await this.mutate(async () => {
      const entry = this.require(id);
      await this.stop(entry);
      await this.storage.update((draft) => {
        const record = draft.connections.find(
          (connection) => connection.id === id,
        );
        if (record) record.enabled = false;
        delete draft.connectionCredentials[id];
      });
      entry.info.enabled = false;
      this.changed();
    });
    return { success: true };
  }
  async remove(id: string): Promise<OperationResult> {
    await this.mutate(async () => {
      await this.stop(this.require(id));
      await this.storage.update((draft) => {
        draft.connections = draft.connections.filter(
          (connection) => connection.id !== id,
        );
        delete draft.connectionCredentials[id];
      });
      this.entries.delete(id);
      this.changed();
    });
    return { success: true };
  }
  /** Tools the agent can use. Some are only for the server's own apps. */
  tools(id: string): readonly Tool[] {
    return this.requireClient(id).tools.filter((tool) =>
      isVisibleTo(tool, "model"),
    );
  }

  getTool(id: string, name: string): Tool | undefined {
    return this.requireClient(id).tools.find((tool) => tool.name === name);
  }

  /**
   * Check a call before asking about it. Only tools the server marks as
   * read-only run without the user's approval.
   */
  reviewCall(
    id: string,
    name: string,
    args: Record<string, unknown>,
    caller: ToolCaller,
  ): ConnectionCallReview {
    const client = this.requireClient(id);
    const { info } = this.require(id);
    const tool = this.getTool(id, name);
    if (!tool || !isVisibleTo(tool, caller))
      throw new ConnectionToolInputError(
        "Unknown connection tool; discover the available tools first",
      );
    client.check(name, args);
    const title = toolTitle(tool);
    const allowed =
      tool.annotations?.readOnlyHint === true ||
      info.allowedTools.includes(name);
    return {
      tool,
      toolTitle: title,
      approval: allowed
        ? null
        : {
            kind: "approval",
            message: `Allow ${info.name} to run “${title}”?`,
            details: approvalDetails(args, tool.inputSchema),
            canRemember: true,
          },
    };
  }

  /** Read something the server offers. Reading never changes anything. */
  async readResource(id: string, uri: string): Promise<ReadResourceResult> {
    const client = this.requireClient(id);
    try {
      return await client.readResource(uri);
    } catch {
      // Transport errors can include headers and provider responses.
      throw new Error("The server could not provide this resource.");
    }
  }

  /** Stop asking before this tool runs. */
  allowTool(id: string, name: string): Promise<OperationResult> {
    return this.setAllowedTools(id, (allowed) =>
      allowed.includes(name) ? allowed : [...allowed, name],
    );
  }

  resetApprovals(id: string): Promise<OperationResult> {
    return this.setAllowedTools(id, () => []);
  }

  private setAllowedTools(
    id: string,
    change: (allowed: string[]) => string[],
  ): Promise<OperationResult> {
    return this.mutate(async () => {
      const entry = this.require(id);
      const allowedTools = change(entry.info.allowedTools);
      await this.storage.update((draft) => {
        const record = draft.connections.find(
          (connection) => connection.id === id,
        );
        if (!record) throw new Error("Connection no longer exists");
        record.allowedTools = allowedTools;
      });
      entry.info = { ...entry.info, allowedTools };
      this.changed();
      return { success: true };
    });
  }

  async call(
    id: string,
    name: string,
    args: Record<string, unknown>,
    options: ConnectionCallOptions = {},
  ): Promise<CallToolResult> {
    const client = this.requireClient(id);
    const entry = this.require(id);
    try {
      return await client.call(name, args, options);
    } catch (error) {
      if (error instanceof ConnectionToolInputError) throw error;
      // The server answered with an error of its own, so the link is healthy.
      // Dropping it would take every tool away over one bad call.
      if (
        error instanceof McpError &&
        error.code !== ErrorCode.RequestTimeout &&
        error.code !== ErrorCode.ConnectionClosed
      ) {
        throw new Error("The remote server reported that the call failed.");
      }
      // A disconnected client may finish after a reconnect. Only the current
      // client owns the connection's status and teardown.
      if (
        entry.client === client &&
        (error instanceof ConnectionAuthorizationRequired ||
          error instanceof UnauthorizedError)
      ) {
        entry.info = {
          ...entry.info,
          status: "needs_auth",
          toolCount: 0,
          error: "Sign in again from Settings",
        };
        entry.client = undefined;
        await client.close();
        this.changed();
      } else if (!options.signal?.aborted && entry.client === client) {
        entry.info = {
          ...entry.info,
          status: "error",
          toolCount: 0,
          error: "Connection interrupted. Reconnect to use its tools again.",
        };
        entry.client = undefined;
        await client.close();
        this.changed();
      }
      // Transport errors can include headers/provider responses. Never persist them in model history.
      throw new Error(
        "The remote call did not complete. Its outcome is unknown; verify remote state before repeating the action.",
      );
    }
  }
  async destroy(): Promise<void> {
    this.stopped = true;
    await this.mutations;
    await Promise.all(
      [...this.entries.values()].map((entry) => this.stop(entry)),
    );
  }
  private require(id: string): RuntimeConnection {
    const entry = this.entries.get(id);
    if (!entry) throw new Error("Unknown connection");
    return entry;
  }
  private requireClient(id: string): McpConnectionClient {
    const { client, info } = this.require(id);
    if (!info.enabled || !client || info.status !== "connected")
      throw new Error("Connection is not available to the agent");
    return client;
  }
  private async stop(entry: RuntimeConnection): Promise<void> {
    entry.controller?.abort();
    await entry.pending;
    await entry.client?.close();
    entry.client = undefined;
    entry.controller = undefined;
    entry.info = {
      ...entry.info,
      status: "disconnected",
      toolCount: 0,
      error: undefined,
    };
  }
  private mutate<T>(operation: () => Promise<T>): Promise<T> {
    const pending = this.mutations.then(() => {
      if (this.stopped) throw new Error("Connections service is stopped");
      return operation();
    });
    this.mutations = pending.catch(() => undefined);
    return pending;
  }
}
