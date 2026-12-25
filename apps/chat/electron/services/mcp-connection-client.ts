import {
  isLoopbackHost,
  type ConnectionRecord,
} from "../../shared/connections.js";
import { z } from "zod";
import type { FetchLike } from "@modelcontextprotocol/sdk/shared/transport.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import type {
  Tool,
  CallToolResult,
  Progress,
  ReadResourceResult,
} from "@modelcontextprotocol/sdk/types.js";
import { withDeadline, type PanelProgress } from "@vokality/ragdoll-extensions";
import type { AgentToolCallOptions } from "../domain/tool-outcome.js";
import { APP_CLIENT_CAPABILITIES } from "./mcp-app.js";
import type { ConnectionCredentialRepository } from "../infrastructure/connection-credential-repository.js";
import type { OAuthRedirectService } from "./oauth-loopback-service.js";
import {
  ConnectionOAuthProvider,
  ConnectionAuthorizationRequired,
} from "./connection-oauth-provider.js";

export class ConnectionToolInputError extends Error {}

function createClient(): Client {
  return new Client(
    { name: "Lumen", version: "1.0.0" },
    { capabilities: APP_CLIENT_CAPABILITIES },
  );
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
  /** Throws a ConnectionToolInputError the model can correct. */
  check(name: string, args: Record<string, unknown>): Record<string, unknown>;
  call(
    name: string,
    args: Record<string, unknown>,
    options?: ConnectionCallOptions,
  ): Promise<CallToolResult>;
  readResource(uri: string, signal?: AbortSignal): Promise<ReadResourceResult>;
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
  private readonly fetcher: FetchLike;
  private readonly connectMs;

  constructor(
    credentials: ConnectionCredentialRepository,
    redirects: OAuthRedirectService,
    openExternal: (url: string) => Promise<void>,
    fetcher: FetchLike = fetch,
    connectMs = CONNECT_MS,
  ) {
    this.credentials = credentials;
    this.redirects = redirects;
    this.openExternal = openExternal;
    this.fetcher = fetcher;
    this.connectMs = connectMs;
  }

  async connect(
    connection: ConnectionRecord,
    interactive: boolean,
    parentSignal: AbortSignal,
  ): Promise<McpConnectionClient> {
    const serverUrl = new URL(connection.serverUrl);
    const lifetime = new AbortController();
    const signal = AbortSignal.any([parentSignal, lifetime.signal]);
    const issuerRequirements = new Map<string, boolean>();
    // Never follow redirects carrying credentials.
    const request: FetchLike = async (input, init) => {
      const target = new URL(
        input instanceof Request ? input.url : String(input),
      );
      if (
        target.protocol !== "https:" &&
        !(target.protocol === "http:" && isLoopbackHost(target.hostname))
      )
        throw new Error("MCP and OAuth endpoints must use HTTPS or local HTTP");
      const response = await this.fetcher(input, {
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
      if (response.ok && target.pathname.includes("/.well-known/")) {
        const metadata = z
          .object({
            issuer: z.string(),
            authorization_response_iss_parameter_supported: z
              .boolean()
              .optional(),
          })
          .safeParse(
            await response
              .clone()
              .json()
              .catch(() => null),
          );
        if (metadata.success)
          issuerRequirements.set(
            metadata.data.issuer,
            metadata.data.authorization_response_iss_parameter_supported ===
              true,
          );
      }
      return response;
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
            (issuer) => issuerRequirements.get(issuer),
          )
        : undefined;
    const stored =
      connection.authentication.type === "bearer"
        ? await this.credentials.load(connection.id)
        : {};
    if (connection.authentication.type === "bearer" && !stored.bearerToken) {
      provider?.endInteractive();
      throw new ConnectionAuthorizationRequired();
    }
    const createTransport = () =>
      new StreamableHTTPClientTransport(serverUrl, {
        authProvider: provider,
        fetch: request,
        requestInit:
          connection.authentication.type === "bearer"
            ? { headers: { Authorization: `Bearer ${stored.bearerToken}` } }
            : undefined,
      });
    let client = createClient();
    const open = () =>
      withDeadline(
        client.connect(createTransport()),
        this.connectMs,
        "The server took too long to connect",
      );
    const cancel = () => {
      provider?.endInteractive();
      void client.close().catch(() => undefined);
    };
    signal.addEventListener("abort", cancel, { once: true });
    const close = async () => {
      signal.removeEventListener("abort", cancel);
      lifetime.abort();
      provider?.endInteractive();
      await client.close();
    };
    try {
      signal.throwIfAborted();
      if (!interactive) await provider?.ensureFresh();
      try {
        await open();
      } catch (error) {
        if (!(error instanceof UnauthorizedError) || !provider || !interactive)
          throw error;
        await provider.finishAuthorization();
        await client.close();
        client = createClient();
        await open();
      }
      provider?.endInteractive();
      const tools: Tool[] = [];
      const cursors = new Set<string>();
      let cursor: string | undefined;
      do {
        const page = await client.listTools(cursor ? { cursor } : undefined, {
          signal,
        });
        tools.push(...page.tools);
        cursor = page.nextCursor;
        if (cursor && cursors.has(cursor))
          throw new Error("MCP server repeated a tools cursor");
        if (cursor) cursors.add(cursor);
        if (tools.length > 1000 || cursors.size > 100)
          throw new Error("MCP tool listing exceeded its limit");
      } while (cursor);
      if (new Set(tools.map((tool) => tool.name)).size !== tools.length)
        throw new Error("MCP server returned duplicate tool names");
      const validator = new AjvJsonSchemaValidator();
      const validators = new Map(
        tools.map((tool) => [
          tool.name,
          validator.getValidator<Record<string, unknown>>(tool.inputSchema),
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
      return {
        tools,
        check,
        call: async (name, args, { signal: callSignal, onProgress } = {}) => {
          signal.throwIfAborted();
          const checked = check(name, args);
          await provider?.ensureFresh();
          return CallToolResultSchema.parse(
            await client.callTool(
              { name, arguments: checked },
              CallToolResultSchema,
              {
                ...requestOptions(callSignal),
                // A slow tool that keeps reporting is still working.
                resetTimeoutOnProgress: true,
                onprogress: (progress) => {
                  const shown = toPanelProgress(progress);
                  if (shown) onProgress?.(shown);
                },
              },
            ),
          );
        },
        readResource: async (uri, callSignal) => {
          signal.throwIfAborted();
          await provider?.ensureFresh();
          return client.readResource({ uri }, requestOptions(callSignal));
        },
        close,
      };
    } catch (error) {
      await close();
      throw error;
    }
  }
}
