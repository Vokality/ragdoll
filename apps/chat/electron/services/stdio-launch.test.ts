import { expect, it } from "bun:test";
import { join } from "node:path";
import { z } from "zod";
import { connectionSaveSchema } from "../../shared/connections.js";
import { ConnectionCredentialRepository } from "../infrastructure/connection-credential-repository.js";
import { createInMemoryStorageRepository } from "../test-support/in-memory-storage-repository.js";
import { readableEncryption } from "../test-support/readable-encryption.js";
import { ConnectionService } from "./connection-service.js";
import { SdkMcpConnectionFactory } from "./mcp-connection-client.js";
import { OAuthLoopbackService } from "./oauth-loopback-service.js";
import { createHostTimersCapability } from "./host-timers-capability.js";
import type { ConfirmStdioLaunch } from "./stdio-launch.js";

const launch = {
  command: process.execPath,
  args: [
    join(import.meta.dir, "../test-support/stdio-mcp-server.ts"),
    "one argument with spaces",
  ],
  cwd: import.meta.dir,
};
const config = { name: "Local", transport: "stdio", ...launch } as const;

function setup(confirm: ConfirmStdioLaunch) {
  const storage = createInMemoryStorageRepository();
  const credentials = new ConnectionCredentialRepository(
    storage,
    readableEncryption,
  );
  const factory = new SdkMcpConnectionFactory(
    credentials,
    new OAuthLoopbackService(2000, createHostTimersCapability(console.error)),
    async () => {
      throw new Error("Local servers don't use browser sign-in");
    },
    confirm,
  );
  const start = () =>
    new ConnectionService(
      storage,
      credentials,
      factory,
      () => {},
      () => false,
    );
  return { service: start(), storage, credentials, start };
}

it("keeps the stdio environment private, starts only after approval, and closes the child on disable", async () => {
  const approvals: string[][] = [];
  const { service, credentials, storage, start } = setup(
    async (command, names) => {
      expect(command).toEqual(launch);
      approvals.push(names);
      return true;
    },
  );
  const env = { FIXTURE_SECRET: "private-value" };
  const { id } = await service.save({ ...config, env });
  expect(JSON.stringify(storage.snapshot())).not.toContain(env.FIXTURE_SECRET);
  expect(JSON.stringify(service.list())).not.toContain("FIXTURE_SECRET");
  expect(approvals).toEqual([]);
  expect((await service.connect(id)).success).toBe(true);
  expect(approvals).toEqual([["FIXTURE_SECRET"]]);
  expect(service.list()[0]).toMatchObject({
    enabled: false,
    status: "connected",
    toolCount: 1,
    skillCount: 1,
  });
  try {
    await service.setEnabled(id, true);
    const { skills } = service.skillSource(id);
    const entry = await skills.lookup("skill://echo/SKILL.md");
    expect((await skills.read(entry)).body).toBe("Read examples.md.");
    expect((await skills.read(entry, "examples.md")).text).toBe(
      "Hello from stdio",
    );
    expect(
      service.reviewCall(id, "echo", { text: "hi" }, "model").approval,
    ).not.toBeNull();
    await expect(service.call(id, "echo", { text: 3 })).rejects.toThrow(
      "Invalid tool arguments",
    );
    const result = await service.call(id, "echo", { text: "hello" });
    expect(result.content).toEqual([{ type: "text", text: "hello" }]);
    expect(result.structuredContent).toMatchObject({
      era: "modern",
      argument: launch.args[1],
      directory: launch.cwd,
      authenticated: true,
    });
    const { pid } = z
      .object({ pid: z.number().int().positive() })
      .parse(result.structuredContent);
    await service.setEnabled(id, false);
    expect(() => process.kill(pid, 0)).toThrow();
    expect((await service.setEnabled(id, true)).success).toBe(true);
  } finally {
    await service.destroy();
  }
  const restored = start();
  try {
    await restored.initialize();
    await restored.restore(id);
    expect(restored.list()[0]?.status).toBe("connected");
    expect(approvals).toHaveLength(1);
    await restored.disconnect(id);
    expect(await credentials.load(id)).toEqual({});
  } finally {
    await restored.destroy();
  }
});

it("never runs an unapproved command in the background or after a refusal", async () => {
  let reviews = 0;
  const { service, credentials } = setup(async () => {
    reviews++;
    return false;
  });
  const { id } = await service.save(config);
  try {
    expect((await service.setEnabled(id, true)).success).toBe(false);
    expect(reviews).toBe(0);
    expect((await service.connect(id)).success).toBe(false);
    expect(reviews).toBe(1);
    expect(await credentials.load(id)).toEqual({});
    expect(service.list()[0]?.toolCount).toBe(0);
  } finally {
    await service.destroy();
  }
});

it("revokes approvals when the program or environment changes and keeps them on rename", async () => {
  const { service, credentials } = setup(async () => true);
  const env = { FIXTURE_SECRET: "private-value" };
  const { id } = await service.save({ ...config, env });
  try {
    expect((await service.connect(id)).success).toBe(true);
    await service.allowTool(id, "echo");
    const renamed = await service.save({ ...config, id, name: "Renamed" });
    expect(renamed.allowedTools).toEqual(["echo"]);
    expect((await credentials.load(id)).stdio).toMatchObject({
      approved: true,
      env,
    });
    await service.setEnabled(id, true);
    const replaced = await service.save({
      ...config,
      id,
      env: { FIXTURE_SECRET: "replacement" },
    });
    expect(replaced).toMatchObject({ enabled: false, allowedTools: [] });
    expect((await credentials.load(id)).stdio?.approved).toBe(false);
    expect((await service.setEnabled(id, true)).success).toBe(false);
    await service.save({ ...config, id, args: ["different.js"] });
    expect(await credentials.load(id)).toEqual({});
    expect(service.list()[0]?.enabled).toBe(false);
  } finally {
    await service.destroy();
  }
});

it("ignores a late approval when a local connection is removed during review", async () => {
  const started = Promise.withResolvers<void>();
  const { service, credentials } = setup(async (_, _names, signal) => {
    started.resolve();
    await new Promise<void>((resolve) =>
      signal.addEventListener("abort", () => resolve(), { once: true }),
    );
    return true;
  });
  const { id } = await service.save(config);
  const connecting = service.connect(id);
  await started.promise;
  await service.remove(id);
  expect((await connecting).success).toBe(false);
  expect(await credentials.load(id)).toEqual({});
  await service.destroy();
});

it("strictly separates process and URL configuration at the save boundary", () => {
  for (const invalid of [
    { command: " " },
    { command: "program\0" },
    { args: "--flag" },
    { args: ["bad\narg"] },
    { env: { "INVALID=NAME": "secret" } },
    { env: { OK: 123 } },
    { approved: true },
    { authentication: { type: "none" } },
    { serverUrl: "https://server.example" },
    { bearerToken: "secret" },
    { origin: { registry: "github", serverName: "test" } },
    { transport: "other" },
  ]) {
    expect(
      connectionSaveSchema.safeParse({ ...config, ...invalid }).success,
    ).toBe(false);
  }
  expect(
    connectionSaveSchema.safeParse({
      name: "Remote",
      serverUrl: "https://server.example",
      authentication: { type: "none" },
      command: "bad",
    }).success,
  ).toBe(false);
});
