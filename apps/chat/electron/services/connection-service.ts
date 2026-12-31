import {
  connectionSaveSchema,
  isLoopbackHost,
  stdioCommandSchema,
  type ConnectionConfig,
  type ConnectionInfo,
  type ConnectionSave,
  type ConnectionRecord,
  type ConnectionState,
} from "../../shared/connections.js";
import type { OperationResult } from "../../shared/operation.js";
import { randomUUID } from "node:crypto";
import {
  ProtocolError,
  SdkError,
  SdkErrorCode,
  UnauthorizedError,
  type Tool,
  type CallToolResult,
  type ReadResourceResult,
} from "@modelcontextprotocol/client";
import type { ApprovalRequest } from "../../shared/tool-input.js";
import { approvalDetails, readableLabel } from "../domain/approval-details.js";
import { StdioApprovalRequired, sameCommand } from "./stdio-launch.js";
import { isVisibleTo, type ToolCaller } from "./mcp-app.js";
import { SkillError } from "./mcp-skills.js";
import type { StorageRepository } from "../infrastructure/storage-repository.js";
import type {
  ConnectionCredentialRepository,
  ConnectionCredentials,
} from "../infrastructure/connection-credential-repository.js";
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

/** The service could not be used, so the call it stopped changed nothing. */
export class ConnectionUnavailableError extends Error {}

interface RuntimeConnection {
  info: ConnectionState;
  /** The user is signing in, which can take minutes. */
  signingIn?: boolean;
  controller?: AbortController;
  client?: McpConnectionClient;
  pending?: Promise<OperationResult>;
}

/** Keep write-only secrets out of records, snapshots and the agent's tool list. */
function splitConnection(input: ConnectionSave): {
  id?: string;
  config: ConnectionConfig;
  credentials?: ConnectionCredentials;
} {
  const saved = connectionSaveSchema.parse(input);
  if (saved.transport === "stdio") {
    const { id, env, ...config } = saved;
    return {
      id,
      config,
      credentials: env
        ? {
            stdio: {
              launch: stdioCommandSchema.parse(config),
              env,
              approved: false,
            },
          }
        : undefined,
    };
  }
  const { id, bearerToken, ...config } = saved;
  return { id, config, credentials: bearerToken ? { bearerToken } : undefined };
}

function sameIdentity(
  previous: ConnectionConfig,
  next: ConnectionConfig,
): boolean {
  if (previous.transport === "stdio")
    return next.transport === "stdio" && sameCommand(previous, next);
  return (
    next.transport === "streamable-http" &&
    previous.serverUrl === next.serverUrl &&
    JSON.stringify(previous.authentication) ===
      JSON.stringify(next.authentication)
  );
}

/** Never send raw transport errors or provider responses to the renderer. */
function connectionFailure(
  error: unknown,
  transport: ConnectionConfig["transport"],
) {
  if (
    error instanceof ConnectionAuthorizationRequired ||
    error instanceof UnauthorizedError
  )
    return {
      status: "needs_auth",
      message:
        "Sign in again, or edit the connection to update its access token.",
    } as const;
  if (error instanceof ConnectionOAuthError)
    return { status: "error", message: error.message } as const;
  if (error instanceof StdioApprovalRequired)
    return {
      status: "error",
      message: "The command wasn’t run. Choose Connect to review it.",
    } as const;
  const message =
    transport === "stdio"
      ? "Could not start this program. Check the command, arguments and folder, then connect again."
      : "Could not connect. Check the web address, sign-in method and your internet connection, then try again.";
  return { status: "error", message } as const;
}

/** A tool's own title, or its name in words when it has none. */
function toolTitle({ name, title, annotations }: Tool): string {
  return title?.trim() || annotations?.title?.trim() || readableLabel(name);
}

function isReadOnly(tool: Tool | undefined): boolean {
  return tool?.annotations?.readOnlyHint === true;
}

function unavailable({
  enabled,
  name,
  status,
}: RuntimeConnection["info"]): ConnectionUnavailableError {
  return new ConnectionUnavailableError(
    !enabled
      ? `Nothing was done. The user has not let you use ${name}. They can turn it on in Settings → Connections.`
      : status === "needs_auth"
        ? `Nothing was done. The user has to sign in to ${name} again in Settings → Connections.`
        : `Nothing was done. ${name} could not be reached. Lumen connects again the next time you use it.`,
  );
}

function connectionInfo({ info, client }: RuntimeConnection): ConnectionInfo {
  const allowedToolTitles = info.allowedTools.map((name) => {
    const tool = client?.tools.find((candidate) => candidate.name === name);
    return tool ? toolTitle(tool) : readableLabel(name);
  });
  return structuredClone({
    ...info,
    allowedToolTitles,
    ...(client?.skills && { skillCount: client.skills.count }),
  });
}

/** Owns configuration, actual connectivity, and whether the agent may use a connection. */
export class ConnectionService {
  private readonly entries = new Map<string, RuntimeConnection>();
  private mutations: Promise<unknown> = Promise.resolve();
  private stopped = false;
  private readonly storage: StorageRepository;
  private readonly credentials: ConnectionCredentialRepository;
  private readonly factory: McpConnectionFactory;
  private readonly changed: () => void;
  private readonly backgroundReady: () => boolean;

  constructor(
    storage: StorageRepository,
    credentials: ConnectionCredentialRepository,
    factory: McpConnectionFactory,
    changed: () => void,
    backgroundReady: () => boolean = () => true,
  ) {
    this.storage = storage;
    this.credentials = credentials;
    this.factory = factory;
    this.changed = changed;
    this.backgroundReady = backgroundReady;
  }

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
        (info.status === "disconnected" || info.status === "error") &&
        (info.transport === "stdio" ||
          this.backgroundReady() ||
          isLoopbackHost(new URL(info.serverUrl).hostname))
      ) {
        void this.connect(info.id, false).catch(console.error);
      }
    }
  }
  /**
   * Connect again before a connection is used, so one outage doesn't take its
   * tools away. A sign-in is left to the user.
   */
  async restore(id: string, signal?: AbortSignal): Promise<void> {
    const entry = this.entries.get(id);
    if (!entry?.info.enabled || entry.client || entry.signingIn) return;
    if (entry.info.status === "needs_auth") return;
    signal?.throwIfAborted();
    const connected = this.connect(id, false);
    // Others may need the connection, so stopping ends only this wait.
    const stop = Promise.withResolvers<never>();
    const onStop = () => stop.reject(signal?.reason);
    signal?.addEventListener("abort", onStop, { once: true });
    try {
      await Promise.race([connected, stop.promise]);
    } finally {
      signal?.removeEventListener("abort", onStop);
    }
  }
  list(): ConnectionInfo[] {
    return [...this.entries.values()].map(connectionInfo);
  }
  async save(input: ConnectionSave): Promise<ConnectionInfo> {
    const saved = await this.mutate(async () => {
      const { id: requestedId, config, credentials } = splitConnection(input);
      const id = requestedId ?? randomUUID();
      const existing = requestedId ? this.require(id) : undefined;
      const previous = existing?.info;
      if (previous && config.transport === "streamable-http") {
        config.origin =
          previous.transport === "streamable-http" &&
          previous.serverUrl === config.serverUrl
            ? previous.origin
            : undefined;
      }
      const changedAuth =
        previous &&
        (credentials !== undefined || !sameIdentity(previous, config));
      const encrypted = credentials
        ? await this.credentials.seal(credentials)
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
    entry.signingIn = interactive;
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
        void client.closed
          ?.then(() => {
            if (entry.client === client && !controller.signal.aborted)
              return this.drop(
                entry,
                "error",
                "The server stopped. Connect again to restart it.",
              );
          })
          .catch(console.error);
        entry.info = {
          ...entry.info,
          status: "connected",
          toolCount: client.tools.filter((tool) => isVisibleTo(tool, "model"))
            .length,
        };
        return { success: true };
      } catch (error) {
        const { status, message } = connectionFailure(
          error,
          entry.info.transport,
        );
        entry.info = {
          ...entry.info,
          status: controller.signal.aborted ? "disconnected" : status,
          toolCount: 0,
          error: controller.signal.aborted ? undefined : message,
        };
        return {
          success: false,
          error: controller.signal.aborted ? "Connection cancelled" : message,
        };
      } finally {
        entry.pending = undefined;
        entry.signingIn = false;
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

  skillSource(id: string) {
    const { skills } = this.requireClient(id);
    if (!skills)
      throw new SkillError("This connection does not offer MCP Skills.");
    return {
      connectionId: id,
      connectionName: this.require(id).info.name,
      skills,
    };
  }

  skillSources() {
    return [...this.entries.values()].flatMap(({ info, client }) =>
      info.enabled && info.status === "connected" && client?.skills
        ? [this.skillSource(info.id)]
        : [],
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
    const allowed = isReadOnly(tool) || info.allowedTools.includes(name);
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

  call(
    id: string,
    name: string,
    args: Record<string, unknown>,
    options: ConnectionCallOptions = {},
  ): Promise<CallToolResult> {
    return this.run(id, name, args, options, true);
  }

  private async run(
    id: string,
    name: string,
    args: Record<string, unknown>,
    options: ConnectionCallOptions,
    canRepeat: boolean,
  ): Promise<CallToolResult> {
    const client = this.requireClient(id);
    const entry = this.require(id);
    const reads = isReadOnly(this.getTool(id, name));
    try {
      return await client.call(name, args, options);
    } catch (error) {
      if (error instanceof ConnectionToolInputError) throw error;
      // The server answered with an error of its own, so the link is healthy.
      // Dropping it would take every tool away over one bad call.
      if (error instanceof ProtocolError) {
        throw new Error("The remote server reported that the call failed.");
      }
      const refused =
        error instanceof ConnectionAuthorizationRequired ||
        error instanceof UnauthorizedError;
      // A disconnected client may finish after a reconnect. Only the current
      // client owns the connection's status and teardown.
      if (entry.client === client && refused) {
        await this.drop(entry, "needs_auth", "Sign in again from Settings");
        throw unavailable(entry.info);
      }
      if (entry.client === client && !options.signal?.aborted)
        await this.drop(
          entry,
          "error",
          "The connection dropped. Lumen connects again when it next uses it.",
        );
      // Reading twice is harmless, so a lost link costs the user nothing. A
      // service that is too slow to answer would only double the wait.
      if (
        reads &&
        canRepeat &&
        !refused &&
        !options.signal?.aborted &&
        !(
          error instanceof SdkError &&
          error.code === SdkErrorCode.RequestTimeout
        )
      ) {
        await this.restore(id, options.signal);
        if (isReadOnly(this.getTool(id, name)))
          return this.run(id, name, args, options, false);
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
      throw unavailable(info);
    return client;
  }
  private async drop(
    entry: RuntimeConnection,
    status: "needs_auth" | "error",
    error: string,
  ): Promise<void> {
    const { client } = entry;
    entry.info = { ...entry.info, status, toolCount: 0, error };
    entry.client = undefined;
    await client?.close();
    this.changed();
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
