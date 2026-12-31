import {
  isLoopbackHost,
  type ConnectionRecord,
  type RemoteConnectionRecord,
} from "../../shared/connections.js";
import { z } from "zod";
import {
  Client,
  StreamableHTTPClientTransport,
  UnauthorizedError,
  type FetchLike,
  type Transport,
  type Tool,
  type CallToolResult,
  type Progress,
  type ReadResourceResult,
} from "@modelcontextprotocol/client";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/client/validators/ajv";
import { ToolSchema } from "@modelcontextprotocol/core";
import { prepareStdio, type ConfirmStdioLaunch } from "./stdio-launch.js";
import { withDeadline, type PanelProgress } from "@vokality/ragdoll-extensions";
import type { AgentToolCallOptions } from "../domain/tool-outcome.js";
import { APP_CLIENT_CAPABILITIES } from "./mcp-app.js";
import { McpSkills } from "./mcp-skills.js";
import type { ConnectionCredentialRepository } from "../infrastructure/connection-credential-repository.js";
import type { OAuthRedirectService } from "./oauth-loopback-service.js";
import {
  ConnectionOAuthProvider,
  ConnectionAuthorizationRequired,
} from "./connection-oauth-provider.js";

export class ConnectionToolInputError extends Error {}

// The wire type permits any JSON value here. JSON Schema only accepts
// a boolean or a schema object as a property definition.
const toolInputSchema = ToolSchema.shape.inputSchema.extend({
  properties: z
    .record(z.string(), z.union([z.boolean(), z.looseObject({})]))
    .optional(),
});

interface PreparedTransport {
  create(): Transport;
  provider?: ConnectionOAuthProvider;
}

/** The SDK negotiates the protocol and owns all message framing and pagination. */
async function openClient(
  transport: Transport,
  connectMs: number,
  signal: AbortSignal,
): Promise<Client> {
  signal.throwIfAborted();
  const client = new Client(
    { name: "Lumen", version: "1.0.0" },
    {
      capabilities: APP_CLIENT_CAPABILITIES,
      versionNegotiation: { mode: "auto", probe: { timeoutMs: 10_000 } },
      listMaxPages: 101,
    },
  );
  const aborted = Promise.withResolvers<never>();
  const cancel = () => aborted.reject(signal.reason);
  signal.addEventListener("abort", cancel, { once: true });
  try {
    await withDeadline(
      Promise.race([client.connect(transport, { signal }), aborted.promise]),
      connectMs,
      "The server took too long to connect",
    );
    return client;
  } catch (error) {
    // During negotiation the SDK may not yet have attached the transport to the client.
    await transport.close();
    throw error;
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

export type ConnectionCallOptions = Pick<
  AgentToolCallOptions,
  "signal" | "onProgress"
>;

const PROGRESS_LABEL_LIMIT = 60;

/** A bar needs a known total. Servers may leave it out or go past it. */
function toPanelProgress({
  progress,
  total,
  message,
}: Progress): PanelProgress | undefined {
  if (total === undefined || total <= 0) return undefined;
  const label = message?.trim();
  return {
    current: Math.min(total, Math.max(0, progress)),
    total,
    ...(label
      ? {
          label:
            label.length > PROGRESS_LABEL_LIMIT
              ? `${label.slice(0, PROGRESS_LABEL_LIMIT - 1)}…`
              : label,
        }
      : {}),
  };
}

export interface McpConnectionClient {
  tools: readonly Tool[];
  skills?: McpSkills;
  /** Throws a ConnectionToolInputError the model can correct. */
  check(name: string, args: Record<string, unknown>): Record<string, unknown>;
  call(
    name: string,
    args: Record<string, unknown>,
    options?: ConnectionCallOptions,
  ): Promise<CallToolResult>;
  readResource(uri: string, signal?: AbortSignal): Promise<ReadResourceResult>;
  /** Resolves if the server ends the session, including an idle child process exit. */
  closed?: Promise<void>;
  close(): Promise<void>;
}
export interface McpConnectionFactory {
  connect(
    connection: ConnectionRecord,
    interactive: boolean,
    signal: AbortSignal,
  ): Promise<McpConnectionClient>;
}

/** A server that starts on demand can be slow. One that never answers must not hold up a reply. */
const CONNECT_MS = 60_000;

export class SdkMcpConnectionFactory implements McpConnectionFactory {
  private readonly credentials: ConnectionCredentialRepository;
  private readonly redirects: OAuthRedirectService;
  private readonly openExternal: (url: string) => Promise<void>;
  private readonly confirmLaunch: ConfirmStdioLaunch;
  private readonly fetcher: FetchLike;
  private readonly connectMs;

  constructor(
    credentials: ConnectionCredentialRepository,
    redirects: OAuthRedirectService,
    openExternal: (url: string) => Promise<void>,
    confirmLaunch: ConfirmStdioLaunch,
    fetcher: FetchLike = fetch,
    connectMs = CONNECT_MS,
  ) {
    this.credentials = credentials;
    this.redirects = redirects;
    this.openExternal = openExternal;
    this.confirmLaunch = confirmLaunch;
    this.fetcher = fetcher;
    this.connectMs = connectMs;
  }

  private async prepareRemote(
    connection: RemoteConnectionRecord,
    interactive: boolean,
    signal: AbortSignal,
  ): Promise<PreparedTransport> {
    const serverUrl = new URL(connection.serverUrl);
    // Never follow redirects carrying credentials.
    const request: FetchLike = async (input, init) => {
      const target = new URL(input);
      if (
        target.protocol !== "https:" &&
        !(target.protocol === "http:" && isLoopbackHost(target.hostname))
      )
        throw new Error("MCP and OAuth endpoints must use HTTPS or local HTTP");
      return this.fetcher(input, {
        ...init,
        redirect: "error",
        signal: AbortSignal.any([
          signal,
          // A tool may stream its answer for longer. The client times each
          // call itself, and allows more for one that reports progress.
          ...(target.href === serverUrl.href
            ? []
            : [AbortSignal.timeout(30_000)]),
          ...(init?.signal ? [init.signal] : []),
        ]),
      });
    };
    const provider =
      connection.authentication.type === "oauth"
        ? await ConnectionOAuthProvider.create(
            connection,
            this.credentials,
            this.redirects,
            this.openExternal,
            request,
            interactive,
            signal,
          )
        : undefined;
    const token =
      connection.authentication.type === "bearer"
        ? (await this.credentials.load(connection.id)).bearerToken
        : undefined;
    if (connection.authentication.type === "bearer" && !token)
      throw new ConnectionAuthorizationRequired();
    return {
      provider,
      create: () =>
        new StreamableHTTPClientTransport(serverUrl, {
          authProvider:
            provider ?? (token ? { token: async () => token } : undefined),
          fetch: request,
        }),
    };
  }

  async connect(
    connection: ConnectionRecord,
    interactive: boolean,
    parentSignal: AbortSignal,
  ): Promise<McpConnectionClient> {
    const lifetime = new AbortController();
    const signal = AbortSignal.any([parentSignal, lifetime.signal]);
    signal.throwIfAborted();
    const { create, provider }: PreparedTransport =
      connection.transport === "stdio"
        ? await prepareStdio(
            connection,
            this.credentials,
            interactive ? this.confirmLaunch : undefined,
            signal,
          )
        : await this.prepareRemote(connection, interactive, signal);
    const open = () => openClient(create(), this.connectMs, signal);
    let active: Client | undefined;
    let closing: Promise<void> | undefined;
    const cancel = () => {
      void close().catch(() => undefined);
    };
    const close = () => {
      signal.removeEventListener("abort", cancel);
      lifetime.abort();
      provider?.endInteractive();
      if (!active) return Promise.resolve();
      return (closing ??= active.close());
    };
    signal.addEventListener("abort", cancel, { once: true });
    try {
      signal.throwIfAborted();
      if (!interactive) await provider?.ensureFresh();
      try {
        active = await open();
      } catch (error) {
        if (!(error instanceof UnauthorizedError) || !provider || !interactive)
          throw error;
        await provider.finishAuthorization();
        active = await open();
      }
      signal.throwIfAborted();
      const client = active;
      provider?.endInteractive();
      const closed = Promise.withResolvers<void>();
      client.onclose = () => closed.resolve();
      const tools = client.getServerCapabilities()?.tools
        ? (await client.listTools(undefined, { signal })).tools
        : [];
      if (tools.length > 1000)
        throw new Error("MCP tool listing exceeded its limit");
      if (new Set(tools.map((tool) => tool.name)).size !== tools.length)
        throw new Error("MCP server returned duplicate tool names");
      const validator = new AjvJsonSchemaValidator();
      const validators = new Map(
        tools.map((tool) => [
          tool.name,
          validator.getValidator<Record<string, unknown>>(
            toolInputSchema.parse(tool.inputSchema),
          ),
        ]),
      );
      const check: McpConnectionClient["check"] = (name, args) => {
        const validate = validators.get(name);
        if (!validate)
          throw new ConnectionToolInputError(
            "Unknown connection tool; discover the available tools first",
          );
        const validated = validate(args);
        if (!validated.valid)
          throw new ConnectionToolInputError(
            `Invalid tool arguments: ${validated.errorMessage}`,
          );
        return validated.data;
      };
      const requestOptions = (callSignal?: AbortSignal) => ({
        signal: AbortSignal.any([signal, ...(callSignal ? [callSignal] : [])]),
        timeout: 60_000,
      });
      const prepareRead = async (callSignal?: AbortSignal) => {
        const options = requestOptions(callSignal);
        options.signal.throwIfAborted();
        await provider?.ensureFresh();
        options.signal.throwIfAborted();
        return options;
      };
      return {
        tools,
        skills: await McpSkills.discover(client, prepareRead),
        closed: closed.promise,
        check,
        call: async (name, args, { signal: callSignal, onProgress } = {}) => {
          signal.throwIfAborted();
          const checked = check(name, args);
          await provider?.ensureFresh();
          return client.callTool(
            { name, arguments: checked },
            {
              ...requestOptions(callSignal),
              // A slow tool that keeps reporting is still working.
              resetTimeoutOnProgress: true,
              onprogress: (progress) => {
                const shown = toPanelProgress(progress);
                if (shown) onProgress?.(shown);
              },
            },
          );
        },
        readResource: async (uri, callSignal) =>
          client.readResource({ uri }, await prepareRead(callSignal)),
        close,
      };
    } catch (error) {
      await close();
      throw error;
    }
  }
}
