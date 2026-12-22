import { ConnectionAuthorizationRequired } from "./connection-oauth-provider.js";
import { connectionSaveSchema } from "../../shared/connections.js";
import { describe, expect, it } from "bun:test";
import { createInMemoryStorageRepository } from "../test-support/in-memory-storage-repository.js";
import { ConnectionCredentialRepository } from "../infrastructure/connection-credential-repository.js";
import { ConnectionService } from "./connection-service.js";
import {
  ConnectionToolInputError,
  type McpConnectionClient,
  type McpConnectionFactory,
} from "./mcp-connection-client.js";
import type { InputResponse } from "../../shared/tool-input.js";
import { ConnectionToolService } from "./connection-tool-service.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import type { PanelProgress } from "@vokality/ragdoll-extensions";

/** A read-only tool runs without asking the user. */
function readClient(
  call: McpConnectionClient["call"] = async () => ({
    content: [{ type: "text", text: "done" }],
  }),
  close = async () => {},
): McpConnectionClient {
  return {
    tools: [
      {
        name: "read",
        inputSchema: { type: "object" },
        annotations: { readOnlyHint: true },
      },
    ],
    check: (_name, args) => args,
    call,
    readResource: async () => ({ contents: [] }),
    close,
  };
}

function setup(
  factory: McpConnectionFactory = {
    connect: async () => readClient(),
  },
) {
  const storage = createInMemoryStorageRepository();
  const credentials = new ConnectionCredentialRepository(storage, {
    isEncryptionAvailable: () => true,
    encryptString: (text) => Buffer.from(text.split("").reverse().join("")),
    decryptString: (buffer) => buffer.toString().split("").reverse().join(""),
  });
  return {
    storage,
    credentials,
    factory,
    service: new ConnectionService(storage, credentials, factory, () => {}),
  };
}
const config = {
  name: "Workspace",
  serverUrl: "https://mcp.example.com/mcp",
  authentication: { type: "bearer" as const },
  bearerToken: "private-access-token",
};

describe("connections", () => {
  it("keeps catalog attribution across restarts and renames but clears it when changing servers", async () => {
    const { service, storage, credentials, factory } = setup();
    const origin = {
      registry: "github",
      serverName: "org.example/docs",
      avatarId: "987",
    } as const;
    const { id } = await service.save({ ...config, origin });
    await service.destroy();
    const restored = new ConnectionService(
      storage,
      credentials,
      factory,
      () => {},
    );
    await restored.initialize();
    expect(restored.list()[0]?.origin).toEqual(origin);
    const renamed = await restored.save({ ...config, id, name: "Docs" });
    expect(renamed.origin).toEqual(origin);
    const changed = await restored.save({
      ...config,
      id,
      origin,
      serverUrl: "https://other.example.org/mcp",
    });
    expect(changed.origin).toBeUndefined();
    await restored.destroy();
  });
  it("keeps credentials encrypted and out of public settings; connect and agent access are separate", async () => {
    const { storage, service, credentials } = setup();
    const saved = await service.save(config);
    expect(JSON.stringify(storage.snapshot())).not.toContain(
      config.bearerToken,
    );
    expect(JSON.stringify(service.list())).not.toContain("Token");
    expect((await credentials.load(saved.id)).bearerToken).toBe(
      config.bearerToken,
    );
    expect(saved.status).toBe("disconnected");
    expect(saved.enabled).toBe(false);
    await service.connect(saved.id);
    expect(service.list()[0]?.status).toBe("connected");
    expect(() => service.tools(saved.id)).toThrow("not available");
    await service.setEnabled(saved.id, true);
    expect(service.tools(saved.id)).toHaveLength(1);
    await service.setEnabled(saved.id, false);
    expect(() => service.tools(saved.id)).toThrow("not available");
    expect((await credentials.load(saved.id)).bearerToken).toBe(
      config.bearerToken,
    );
    await service.disconnect(saved.id);
    expect(await credentials.load(saved.id)).toEqual({});
    await service.destroy();
  });
  it("clears credentials when the resource changes and preserves them on a rename", async () => {
    const { service, credentials } = setup();
    const saved = await service.save(config);
    await service.save({
      id: saved.id,
      name: "Renamed",
      serverUrl: config.serverUrl,
      authentication: config.authentication,
    });
    expect((await credentials.load(saved.id)).bearerToken).toBe(
      config.bearerToken,
    );
    await service.save({
      id: saved.id,
      name: "Renamed",
      serverUrl: "https://different.example/mcp",
      authentication: config.authentication,
    });
    expect(await credentials.load(saved.id)).toEqual({});
    await service.remove(saved.id);
    expect(service.list()).toEqual([]);
  });
  it("cancels an in-progress login before remove and cannot resurrect it", async () => {
    const started = Promise.withResolvers<void>();
    const { service, storage } = setup({
      connect: async (_record, _interactive, signal) => {
        started.resolve();
        await new Promise<void>((_resolve, reject) =>
          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          }),
        );
        throw new Error("unreachable");
      },
    });
    const saved = await service.save(config);
    const connecting = service.connect(saved.id);
    await started.promise;
    expect(service.list()[0]?.status).toBe("connecting");
    await service.remove(saved.id);
    expect((await connecting).success).toBe(false);
    expect(service.list()).toEqual([]);
    expect(storage.snapshot().connectionCredentials).toEqual({});
  });
  it("reconnects enabled connections on startup without blocking or opening a browser", async () => {
    const attempts: boolean[] = [];
    const factory: McpConnectionFactory = {
      connect: async (_record, interactive) => {
        attempts.push(interactive);
        throw new Error("remote failure with PRIVATE_HEADER");
      },
    };
    const { service, storage, credentials } = setup(factory);
    const saved = await service.save(config);
    await service.setEnabled(saved.id, true);
    await service.destroy();
    const restored = new ConnectionService(
      storage,
      credentials,
      factory,
      () => {},
    );
    await restored.initialize();
    await Bun.sleep(0);
    expect(attempts).toEqual([false, false]);
    expect(restored.list()[0]?.status).toBe("error");
    expect(JSON.stringify(restored.list())).not.toContain("PRIVATE_HEADER");
    await restored.destroy();
  });
  it("routes actual remote results through host tools and rejects calls after disable", async () => {
    const { service } = setup();
    const saved = await service.save(config);
    await service.setEnabled(saved.id, true);
    const tools = new ConnectionToolService(
      {
        getTools: () => [],
        getToolsForExtension: () => [],
        executeTool: async () => ({ success: false, error: "unknown" }),
      },
      service,
    );
    const args = { connectionId: saved.id, toolName: "read", arguments: {} };
    const result = await tools.executeTool("lumen_call_connection_tool", args);
    expect(result).toMatchObject({
      success: true,
      data: { content: [{ text: "done" }] },
    });
    await service.setEnabled(saved.id, false);
    expect(
      (await tools.executeTool("lumen_call_connection_tool", args)).success,
    ).toBe(false);
    await service.destroy();
  });
  it("reconnects an enabled connection after it is renamed", async () => {
    const { service } = setup();
    const saved = await service.save(config);
    await service.setEnabled(saved.id, true);
    expect(service.list()[0]?.status).toBe("connected");

    await service.save({
      id: saved.id,
      name: "Renamed",
      serverUrl: config.serverUrl,
      authentication: config.authentication,
    });
    // The reconnect runs after the save resolves, like the startup connects.
    for (
      let attempt = 0;
      attempt < 50 && service.list()[0]?.status !== "connected";
      attempt++
    ) {
      await new Promise((resolve) => setTimeout(resolve, 1));
    }

    expect(service.list()[0]).toMatchObject({
      name: "Renamed",
      status: "connected",
      enabled: true,
    });
    expect(service.tools(saved.id)).toHaveLength(1);
    await service.destroy();
  });
  it("ignores a late authorization error from a replaced client", async () => {
    const firstCall = Promise.withResolvers<never>();
    let opened = 0;
    const closed: number[] = [];
    const { service } = setup({
      connect: async () => {
        const id = ++opened;
        return readClient(
          async () => firstCall.promise,
          async () => {
            closed.push(id);
          },
        );
      },
    });
    const saved = await service.save(config);
    await service.setEnabled(saved.id, true);
    const old = service.call(saved.id, "read", {});
    await service.setEnabled(saved.id, false);
    await service.setEnabled(saved.id, true);
    firstCall.reject(new ConnectionAuthorizationRequired());
    await expect(old).rejects.toThrow("outcome is unknown");
    expect(service.list()[0]?.status).toBe("connected");
    expect(service.tools(saved.id)).toHaveLength(1);
    expect(closed).toEqual([1]);
    await service.destroy();
  });
  it("keeps the connection when the server itself rejects one call", async () => {
    let closed = 0;
    const { service } = setup({
      connect: async () =>
        readClient(
          async () => {
            throw new McpError(ErrorCode.InvalidParams, "bad arguments");
          },
          async () => {
            closed += 1;
          },
        ),
    });
    const saved = await service.save(config);
    await service.setEnabled(saved.id, true);

    await expect(service.call(saved.id, "read", {})).rejects.toThrow(
      "reported that the call failed",
    );

    expect(service.list()[0]?.status).toBe("connected");
    expect(closed).toBe(0);
    await service.destroy();
  });
  it("validates remote addresses and rejects misplaced credentials", () => {
    for (const serverUrl of [
      "http://public.example/mcp",
      "https://token@host/mcp",
      "https://host/mcp?token=secret",
      "file:///tmp/server",
    ]) {
      expect(
        connectionSaveSchema.safeParse({ ...config, serverUrl }).success,
      ).toBe(false);
    }
    expect(
      connectionSaveSchema.safeParse({
        ...config,
        authentication: { type: "none" },
      }).success,
    ).toBe(false);
  });
});

it("a cancelled credential write cannot restore tokens after disconnect", async () => {
  const { service, credentials } = setup();
  const saved = await service.save(config);
  const controller = new AbortController();
  controller.abort();
  await service.disconnect(saved.id);
  await expect(
    credentials.save(
      saved.id,
      { bearerToken: "late-refresh" },
      controller.signal,
    ),
  ).rejects.toThrow();
  expect(await credentials.load(saved.id)).toEqual({});
});

it("credential encryption failure does not create a partial saved connection", async () => {
  const storage = createInMemoryStorageRepository();
  const credentials = new ConnectionCredentialRepository(storage, {
    isEncryptionAvailable: () => false,
    encryptString: () => {
      throw new Error("unavailable");
    },
    decryptString: () => {
      throw new Error("unavailable");
    },
  });
  const service = new ConnectionService(
    storage,
    credentials,
    setup().factory,
    () => {},
  );
  await expect(service.save(config)).rejects.toThrow(
    "Secure credential storage",
  );
  expect(service.list()).toEqual([]);
  expect(storage.snapshot().connections).toEqual([]);
});

it("starts local servers offline and resumes only enabled remote connections once", async () => {
  const { storage, credentials, factory } = setup();
  const local = crypto.randomUUID(),
    remote = crypto.randomUUID();
  await storage.update((draft) => {
    for (const [id, serverUrl] of [
      [local, "http://localhost:3000/mcp"],
      [remote, config.serverUrl],
    ] as const) {
      draft.connections.push({
        id,
        name: id,
        enabled: true,
        allowedTools: [],
        serverUrl,
        authentication: { type: "none" },
      });
    }
  });
  let online = false;
  const started: string[] = [];
  const localStarted = Promise.withResolvers<void>();
  const remoteStarted = Promise.withResolvers<void>();
  const service = new ConnectionService(
    storage,
    credentials,
    {
      connect: async (info, interactive, signal) => {
        started.push(info.id);
        if (info.id === local) localStarted.resolve();
        if (info.id === remote) remoteStarted.resolve();
        return factory.connect(info, interactive, signal);
      },
    },
    () => {},
    () => online,
  );
  try {
    await service.initialize();
    await localStarted.promise;
    expect(started).toEqual([local]);
    expect(service.list().find((s) => s.id === remote)?.status).toBe(
      "disconnected",
    );
    online = true;
    service.resumeDeferredConnections();
    service.resumeDeferredConnections();
    await remoteStarted.promise;
    expect(started).toEqual([local, remote]);
  } finally {
    await service.destroy();
  }
});

describe("connection approvals", () => {
  const input = { type: "object" as const };
  async function connected() {
    const sent: string[] = [];
    const fixture = setup({
      connect: async () => ({
        tools: [
          { name: "read", inputSchema: input, annotations: { readOnlyHint: true } },
          { name: "send", title: "Send message", inputSchema: input },
        ],
        check: (_name, args) => {
          if ("invalid" in args)
            throw new ConnectionToolInputError("Invalid tool arguments");
          return args;
        },
        call: async (name, _args, { onProgress } = {}) => {
          sent.push(name);
          onProgress?.({ current: 1, total: 2 });
          return { content: [{ type: "text", text: "done" }] };
        },
        readResource: async () => ({ contents: [] }),
        close: async () => {},
      }),
    });
    const { id } = await fixture.service.save(config);
    await fixture.service.setEnabled(id, true);
    const tools = new ConnectionToolService(
      {
        getTools: () => [],
        getToolsForExtension: () => [],
        executeTool: async () => ({ success: false, error: "unknown" }),
      },
      fixture.service,
    );
    const call = (
      toolName: string,
      args: Record<string, unknown> = {},
      response?: InputResponse,
    ) =>
      tools.executeTool(
        "lumen_call_connection_tool",
        { connectionId: id, toolName, arguments: args },
        response && {
          exchanges: [
            {
              request: {
                kind: "approval",
                message: "Allow?",
                details: [],
                canRemember: true,
              },
              response,
            },
          ],
        },
      );
    return { ...fixture, id, sent, tools, call };
  }

  it("names the service on the cue and passes its progress on", async () => {
    const { service, id, tools } = await connected();
    const name = "lumen_call_connection_tool";
    const args = { connectionId: id, toolName: "read", arguments: {} };
    expect(tools.getToolActivity(name, args)?.label).toBe("Using Workspace");
    expect(tools.getToolActivity(name, {})?.label).toBe("Using a connection");
    const steps: PanelProgress[] = [];
    await tools.executeTool(name, args, {
      onProgress: (step) => {
        steps.push(step);
      },
    });
    expect(steps).toEqual([{ current: 1, total: 2 }]);
    await service.destroy();
  });

  it("asks before a tool that can change something, but not to read or for invalid input", async () => {
    const { service, sent, call } = await connected();
    expect(await call("read")).toMatchObject({ success: true });
    expect(await call("send", { to: "Dana", count: 2 })).toMatchObject({
      status: "input-required",
      request: {
        kind: "approval",
        message: "Allow Workspace to run “Send message”?",
        details: [
          { label: "To", value: "Dana" },
          { label: "Count", value: "2" },
        ],
        canRemember: true,
      },
    });
    expect(await call("send", { invalid: true })).toMatchObject({
      success: false,
      error: "Invalid tool arguments",
    });
    expect(sent).toEqual(["read"]);
    expect(
      await call("send", {}, { action: "approve", remember: false }),
    ).toMatchObject({ success: true });
    expect(sent).toEqual(["read", "send"]);
    expect(await call("send")).toMatchObject({ status: "input-required" });
    await service.destroy();
  });

  it("remembers an approval across restarts until it is reset or the server changes", async () => {
    const { service, storage, id, call } = await connected();
    await call("send", {}, { action: "approve", remember: true });
    expect(await call("send")).toMatchObject({ success: true });
    expect(storage.snapshot().connections[0]?.allowedTools).toEqual(["send"]);
    expect(service.list()[0]).toMatchObject({
      allowedTools: ["send"],
      allowedToolTitles: ["Send message"],
    });
    await service.save({
      id,
      name: "Renamed",
      serverUrl: config.serverUrl,
      authentication: config.authentication,
    });
    expect(service.list()[0]?.allowedTools).toEqual(["send"]);
    await service.resetApprovals(id);
    expect(storage.snapshot().connections[0]?.allowedTools).toEqual([]);

    await service.allowTool(id, "send");
    await service.save({
      ...config,
      id,
      serverUrl: "https://different.example/mcp",
    });
    expect(service.list()[0]?.allowedTools).toEqual([]);
    await service.destroy();
  });
});
