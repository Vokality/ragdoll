import { readableEncryption } from "../test-support/readable-encryption.js";
import type { RemoteConnectionRecord } from "../../shared/connections.js";
import { describe, expect, it, spyOn } from "bun:test";
import { createHash } from "node:crypto";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import type { Progress } from "@modelcontextprotocol/client";
import type { PanelProgress } from "@vokality/ragdoll-extensions";
import { z } from "zod";
import { SdkMcpConnectionFactory } from "./mcp-connection-client.js";
import { ConnectionAuthorizationRequired } from "./connection-oauth-provider.js";
import { ConnectionCredentialRepository } from "../infrastructure/connection-credential-repository.js";
import { createInMemoryStorageRepository } from "../test-support/in-memory-storage-repository.js";
import { OAuthLoopbackService } from "./oauth-loopback-service.js";
import { createHostTimersCapability } from "./host-timers-capability.js";

const progressMetaSchema = z.object({
  progressToken: z.union([z.string(), z.number()]),
});

async function fixture(
  options: {
    invalidState?: boolean;
    invalidIssuer?: boolean;
    missingIssuer?: boolean;
    oidc?: boolean;
    expiresIn?: number;
    deny?: boolean;
    /** The user closes the browser without answering. */
    abandon?: boolean;
    auth?: boolean;
    handler?: ReturnType<typeof createMcpHandler>;
    resourcesOnly?: boolean;
    /** The server never confirms that it is ready. */
    silent?: boolean;
    connectMs?: number;
    /** Sent while a tool runs, before its result. */
    progress?: Progress[];
  } = {},
) {
  const calls: string[] = [];
  const tokenRequests: URLSearchParams[] = [];
  const authorizations: URL[] = [];
  const clientCapabilities: unknown[] = [];
  let accessToken = "access-one";
  let challenge = "";
  const rpc = z.object({
    id: z.union([z.number(), z.string()]).optional(),
    method: z.string(),
    params: z.record(z.string(), z.unknown()).optional(),
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      const base = url.origin;
      if (url.pathname.startsWith("/.well-known/oauth-protected-resource"))
        return Response.json({
          resource: `${base}/mcp`,
          authorization_servers: [base],
          scopes_supported: ["read"],
        });
      if (
        url.pathname === "/.well-known/oauth-authorization-server" &&
        options.oidc
      )
        return new Response(null, { status: 404 });
      if (
        url.pathname === "/.well-known/oauth-authorization-server" ||
        url.pathname === "/.well-known/openid-configuration"
      )
        return Response.json({
          jwks_uri: `${base}/jwks`,
          subject_types_supported: ["public"],
          id_token_signing_alg_values_supported: ["RS256"],
          issuer: base,
          authorization_endpoint: `${base}/authorize`,
          token_endpoint: `${base}/token`,
          registration_endpoint: `${base}/register`,
          response_types_supported: ["code"],
          code_challenge_methods_supported: ["S256"],
          authorization_response_iss_parameter_supported: true,
        });
      if (url.pathname === "/register") {
        const input = z
          .object({ redirect_uris: z.array(z.string()) })
          .parse(await request.json());
        return Response.json({
          client_id: "lumen-test",
          redirect_uris: input.redirect_uris,
        });
      }
      if (url.pathname === "/token") {
        const input = new URLSearchParams(await request.text());
        tokenRequests.push(input);
        if (input.get("grant_type") === "authorization_code") {
          const verifier = input.get("code_verifier") ?? "";
          if (
            createHash("sha256").update(verifier).digest("base64url") !==
            challenge
          )
            return Response.json({ error: "invalid_grant" }, { status: 400 });
          return Response.json({
            access_token: accessToken,
            refresh_token: "refresh-one",
            token_type: "Bearer",
            expires_in: options.expiresIn ?? 3600,
          });
        }
        accessToken = "access-refreshed";
        return Response.json({
          access_token: accessToken,
          refresh_token: "refresh-rotated",
          token_type: "Bearer",
          expires_in: 3600,
        });
      }
      if (url.pathname !== "/mcp") return new Response(null, { status: 404 });
      if (
        options.auth !== false &&
        request.headers.get("Authorization") !== `Bearer ${accessToken}`
      )
        return new Response(null, {
          status: 401,
          headers: {
            "WWW-Authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp", scope="read"`,
          },
        });
      if (options.handler) return options.handler.fetch(request);
      if (request.method !== "POST") return new Response(null, { status: 405 });
      const message = rpc.parse(await request.json());
      calls.push(message.method);
      if (message.method === "server/discover")
        return new Response(null, { status: 400 });
      if (message.id === undefined)
        return options.silent
          ? new Promise<Response>(() => {})
          : new Response(null, { status: 202 });
      if (message.method === "initialize")
        clientCapabilities.push(message.params?.capabilities);
      if (message.method === "resources/read")
        return Response.json({
          jsonrpc: "2.0",
          id: message.id,
          result: { contents: [{ uri: message.params?.uri, text: "Hello" }] },
        });
      const result =
        message.method === "initialize"
          ? {
              protocolVersion: "2025-03-26",
              capabilities: options.resourcesOnly
                ? { resources: {} }
                : { tools: {}, resources: {} },
              serverInfo: { name: "Fixture", version: "1" },
            }
          : message.method === "tools/list"
            ? message.params?.cursor
              ? { tools: [{ name: "second", inputSchema: { type: "object" } }] }
              : {
                  tools: [
                    {
                      name: "echo",
                      inputSchema: {
                        type: "object",
                        properties: { text: { type: "string" } },
                        required: ["text"],
                        additionalProperties: false,
                      },
                    },
                  ],
                  nextCursor: "page-two",
                }
            : { content: [{ type: "text", text: "Echo completed" }] };
      const response = { jsonrpc: "2.0", id: message.id, result };
      if (message.method !== "tools/call" || !options.progress)
        return Response.json(response);
      const { progressToken } = progressMetaSchema.parse(message.params?._meta);
      const notifications = options.progress.map((step) => ({
        jsonrpc: "2.0",
        method: "notifications/progress",
        params: { progressToken, ...step },
      }));
      return new Response(
        [...notifications, response]
          .map((event) => `data: ${JSON.stringify(event)}\n\n`)
          .join(""),
        { headers: { "Content-Type": "text/event-stream" } },
      );
    },
  });
  const connection: RemoteConnectionRecord = {
    transport: "streamable-http",
    id: crypto.randomUUID(),
    name: "Fixture",
    enabled: true,
    allowedTools: [],
    serverUrl: new URL("/mcp", server.url).href,
    authentication:
      options.auth === false ? { type: "none" } : { type: "oauth" },
  };
  const storage = createInMemoryStorageRepository({
    connections: [connection],
  });
  const credentials = new ConnectionCredentialRepository(
    storage,
    readableEncryption,
  );
  const redirects = new OAuthLoopbackService(
    options.abandon ? 20 : 2000,
    createHostTimersCapability(console.error),
  );
  const factory = new SdkMcpConnectionFactory(
    credentials,
    redirects,
    async (value) => {
      const url = new URL(value);
      authorizations.push(url);
      if (options.abandon) return;
      challenge = url.searchParams.get("code_challenge") ?? "";
      const callback = new URL(url.searchParams.get("redirect_uri") ?? "");
      callback.searchParams.set(
        "state",
        options.invalidState ? "wrong" : (url.searchParams.get("state") ?? ""),
      );
      if (!options.missingIssuer)
        callback.searchParams.set(
          "iss",
          options.invalidIssuer ? "https://wrong.example" : server.url.origin,
        );
      callback.searchParams.set(
        options.deny ? "error" : "code",
        options.deny ? "access_denied" : "valid-code",
      );
      await fetch(callback);
    },
    async () => false,
    fetch,
    options.connectMs,
  );
  return {
    connection,
    factory,
    credentials,
    storage,
    calls,
    tokenRequests,
    authorizations,
    clientCapabilities,
    close: () => {
      redirects.destroy();
      server.stop(true);
    },
  };
}

describe("MCP SDK connection transport", () => {
  it("signs in to a modern-only server, discovers its tools and reconnects without a second login", async () => {
    const handler = createMcpHandler(
      ({ era }) => {
        const server = new McpServer({ name: "Modern", version: "1" });
        server.registerTool("version", {}, () => ({
          content: [{ type: "text", text: era }],
        }));
        return server;
      },
      { legacy: "reject" },
    );
    const test = await fixture({ handler });
    try {
      for (const interactive of [true, false]) {
        const client = await test.factory.connect(
          test.connection,
          interactive,
          new AbortController().signal,
        );
        try {
          expect(client.tools.map((tool) => tool.name)).toEqual(["version"]);
          expect((await client.call("version", {})).content).toEqual([
            { type: "text", text: "modern" },
          ]);
        } finally {
          await client.close();
        }
      }
      expect(test.authorizations).toHaveLength(1);
      expect(test.authorizations[0]?.searchParams.get("scope")).toBe("read");
      expect(test.tokenRequests).toHaveLength(1);
      expect(test.tokenRequests[0]?.get("resource")).toBe(
        test.connection.serverUrl,
      );
    } finally {
      await handler.close();
      test.close();
    }
  });

  it("requests interactive sign-in when a protected server has no saved grant", async () => {
    const test = await fixture();
    try {
      await expect(
        test.factory.connect(
          test.connection,
          false,
          new AbortController().signal,
        ),
      ).rejects.toThrow(ConnectionAuthorizationRequired);
      expect(test.authorizations).toEqual([]);
      expect(test.tokenRequests).toEqual([]);
    } finally {
      test.close();
    }
  });

  it("sends a saved bearer token without opening a browser", async () => {
    const test = await fixture();
    try {
      await test.credentials.save(test.connection.id, {
        bearerToken: "access-one",
      });
      const client = await test.factory.connect(
        { ...test.connection, authentication: { type: "bearer" } },
        false,
        new AbortController().signal,
      );
      expect(client.tools).toHaveLength(2);
      expect(test.authorizations).toEqual([]);
      await client.close();
    } finally {
      test.close();
    }
  });

  it("connects to resource-only servers without requesting tools", async () => {
    const test = await fixture({ auth: false, resourcesOnly: true });
    try {
      const client = await test.factory.connect(
        test.connection,
        false,
        new AbortController().signal,
      );
      expect(test.calls).not.toContain("tools/list");
      expect(test.calls).not.toContain("skills/list");
      expect(client.skills).toBeUndefined();
      expect(client.tools).toEqual([]);
      expect(
        (await client.readResource("ui://demo/app")).contents,
      ).toHaveLength(1);
      await client.close();
    } finally {
      test.close();
    }
  });

  it("shows a tool's progress only when it fits a bar", async () => {
    const test = await fixture({
      auth: false,
      progress: [
        { progress: 1, total: 4, message: " Reading files " },
        { progress: 2 },
        { progress: 3, total: 0 },
        { progress: 9, total: 4, message: "x".repeat(200) },
      ],
    });
    try {
      const client = await test.factory.connect(
        test.connection,
        false,
        new AbortController().signal,
      );
      const steps: PanelProgress[] = [];
      const result = await client.call(
        "echo",
        { text: "hello" },
        {
          onProgress: (step) => {
            steps.push(step);
          },
        },
      );
      expect(result.content).toEqual([
        { type: "text", text: "Echo completed" },
      ]);
      expect(steps).toEqual([
        { current: 1, total: 4, label: "Reading files" },
        { current: 4, total: 4, label: `${"x".repeat(59)}…` },
      ]);
      await client.close();
    } finally {
      test.close();
    }
  });

  it("offers to show apps and reads the resources behind them", async () => {
    const test = await fixture({ auth: false });
    try {
      const client = await test.factory.connect(
        test.connection,
        false,
        new AbortController().signal,
      );
      expect(test.clientCapabilities).toEqual([
        {
          extensions: {
            "io.modelcontextprotocol/ui": {
              mimeTypes: ["text/html;profile=mcp-app"],
            },
          },
        },
      ]);
      expect(await client.readResource("ui://demo/app")).toEqual({
        contents: [{ uri: "ui://demo/app", text: "Hello" }],
      });
      await client.close();
    } finally {
      test.close();
    }
  });

  it("performs discovery, PKCE, issuer validation, exchange, pagination and validated remote calls", async () => {
    const test = await fixture();
    try {
      const client = await test.factory.connect(
        test.connection,
        true,
        new AbortController().signal,
      );
      expect(client.tools.map((tool) => tool.name)).toEqual(["echo", "second"]);
      expect(test.authorizations[0]?.searchParams.get("resource")).toBe(
        test.connection.serverUrl,
      );
      expect(test.authorizations[0]?.searchParams.get("scope")).toBe("read");
      expect(test.tokenRequests[0]?.get("resource")).toBe(
        test.connection.serverUrl,
      );
      expect(
        test.tokenRequests[0]?.get("code_verifier")?.length,
      ).toBeGreaterThan(40);
      await expect(client.call("echo", { text: 42 })).rejects.toThrow(
        "Invalid tool arguments",
      );
      expect(
        test.calls.filter((method) => method === "tools/call"),
      ).toHaveLength(0);
      expect((await client.call("echo", { text: "hello" })).content).toEqual([
        { type: "text", text: "Echo completed" },
      ]);
      await client.close();
      const restored = await test.factory.connect(
        test.connection,
        false,
        new AbortController().signal,
      );
      expect(restored.tools).toHaveLength(2);
      expect(test.authorizations).toHaveLength(1);
      await restored.close();
    } finally {
      test.close();
    }
  });
  it("refreshes expiring tokens once before concurrent calls and saves rotation", async () => {
    const test = await fixture({ expiresIn: 1 });
    try {
      const client = await test.factory.connect(
        test.connection,
        true,
        new AbortController().signal,
      );
      await Promise.all([
        client.call("echo", { text: "one" }),
        client.call("echo", { text: "two" }),
      ]);
      expect(
        test.tokenRequests.filter(
          (request) => request.get("grant_type") === "refresh_token",
        ),
      ).toHaveLength(1);
      expect(
        (await test.credentials.load(test.connection.id)).oauth?.tokens
          ?.refresh_token,
      ).toBe("refresh-rotated");
      expect(test.authorizations).toHaveLength(1);
      await client.close();
    } finally {
      test.close();
    }
  });
  for (const options of [
    { invalidState: true },
    { invalidIssuer: true },
    { missingIssuer: true },
    { missingIssuer: true, oidc: true },
    { deny: true },
  ]) {
    it(`rejects invalid callbacks before token exchange: ${JSON.stringify(options)}`, async () => {
      const test = await fixture(options);
      try {
        await expect(
          test.factory.connect(
            test.connection,
            true,
            new AbortController().signal,
          ),
        ).rejects.toThrow();
        expect(test.tokenRequests).toHaveLength(0);
      } finally {
        test.close();
      }
    });
  }
  it.each([
    [{ deny: true }, "wasn’t given access"],
    [{ abandon: true }, "didn’t finish signing in"],
  ])("explains a sign-in that did not finish: %p", async (options, reason) => {
    const test = await fixture(options);
    try {
      await expect(
        test.factory.connect(
          test.connection,
          true,
          new AbortController().signal,
        ),
      ).rejects.toThrow(reason);
    } finally {
      test.close();
    }
  });
  it("connects unauthenticated servers without starting OAuth", async () => {
    const test = await fixture({ auth: false });
    try {
      const client = await test.factory.connect(
        test.connection,
        true,
        new AbortController().signal,
      );
      expect(client.tools).toHaveLength(2);
      expect(test.authorizations).toHaveLength(0);
      await client.close();
    } finally {
      test.close();
    }
  });
  it("gives up on a server that never finishes connecting", async () => {
    const f = await fixture({ auth: false, silent: true, connectMs: 50 });
    try {
      await expect(
        f.factory.connect(f.connection, false, new AbortController().signal),
      ).rejects.toThrow("took too long");
      expect(f.calls).not.toContain("tools/list");
    } finally {
      f.close();
    }
  });

  it("limits sign-in requests but not how long a tool may answer", async () => {
    const expired = spyOn(AbortSignal, "timeout").mockImplementation(() =>
      AbortSignal.abort(new Error("Took too long")),
    );
    const open = await fixture({ auth: false });
    const signIn = await fixture();
    try {
      const { signal } = new AbortController();
      const client = await open.factory.connect(open.connection, true, signal);
      expect(await client.call("echo", { text: "hi" }, { signal })).toEqual({
        content: [{ type: "text", text: "Echo completed" }],
      });
      await client.close();
      await expect(
        signIn.factory.connect(signIn.connection, true, signal),
      ).rejects.toThrow("Took too long");
    } finally {
      expired.mockRestore();
      open.close();
      signIn.close();
    }
  });
});
