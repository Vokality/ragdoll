import { $ } from "bun";
import { afterEach, beforeEach, expect, it } from "bun:test";

const script = `${import.meta.dir}/verify-architecture.ts`;
let root: string;

beforeEach(async () => {
  root = (await $`mktemp -d`.text()).trim();
  for (const name of ["ragdoll", "ragdoll-extensions", "ragdoll-extension-a"])
    await write(
      `packages/${name}/package.json`,
      `{"name":"@vokality/${name}"}`,
    );
});
afterEach(async () => {
  await $`rm -rf ${root}`;
});

const write = (path: string, contents: string) =>
  Bun.write(`${root}/${path}`, contents);
async function check() {
  const { exitCode, stderr } = await $`bun ${script} ${root}`.nothrow().quiet();
  return { exitCode, report: stderr.toString() };
}

it("accepts packages that follow the dependency direction", async () => {
  await write(
    "packages/ragdoll-extension-a/src/index.ts",
    `import { z } from "@vokality/ragdoll-extensions";`,
  );
  expect(await check()).toEqual({ exitCode: 0, report: "" });
});

it.each([
  [
    "packages/ragdoll/src/index.ts",
    `import "@vokality/ragdoll-extensions";`,
    "character core cannot depend on apps or extensions",
  ],
  [
    "packages/ragdoll-extensions/src/registry.ts",
    `import { useState } from "react";`,
    "must remain React-free",
  ],
  [
    "packages/ragdoll-extensions/src/slots.ts",
    `import { createPortal } from "react-dom";`,
    "must remain React-free",
  ],
  [
    "packages/ragdoll-extensions/src/slots.ts",
    `import { Star } from "@phosphor-icons/react";`,
    "must remain React-free",
  ],
  [
    "packages/ragdoll-extensions/src/slots.ts",
    `import { useSlotState } from "./ui/hooks.js";`,
    "must remain React-free",
  ],
  [
    "packages/ragdoll-extensions/src/registry.ts",
    `import "@vokality/ragdoll";`,
    "the extension framework cannot depend on",
  ],
  [
    "packages/ragdoll/src/variants/built-ins.ts",
    `import { useState } from "react";`,
    "character variants entrypoint must remain React-free",
  ],
  [
    "examples/extension-weather/src/index.ts",
    `import "electron";`,
    "example extensions cannot depend on",
  ],
  [
    "packages/ragdoll-extension-a/src/index.ts",
    `export { b } from "../../ragdoll-extension-b/src/index.js";`,
    "extension packages cannot depend on",
  ],
  [
    "packages/ragdoll-extension-a/package.json",
    `{"name":"@vokality/ragdoll-extension-a","dependencies":{"electron":"1"}}`,
    "extension packages cannot depend on",
  ],
  [
    "apps/chat/src/app.tsx",
    `const electron = await import("electron");`,
    "renderer and shared contracts cannot depend on the Electron host",
  ],
  [
    "apps/chat/electron/domain/chat.ts",
    `import { storage } from "../infrastructure/storage.js";`,
    "chat domain cannot depend on host services",
  ],
  [
    "apps/chat/electron/services/chat.ts",
    `send("chat:send-message");`,
    "must be declared in IPC_CHANNELS",
  ],
  [
    "apps/chat/src/form.tsx",
    `const field = <input name="a" />;`,
    "Use a shared control",
  ],
  [
    "apps/chat/electron/extension-isolation/protocol.ts",
    `import { conversationEventInputSchema } from "../domain/conversation.js";`,
    "sandboxed extension runtime cannot depend on",
  ],
  [
    "apps/chat/electron/extension-isolation/extension-preload.ts",
    `import { readFile } from "node:fs/promises";`,
    "preload imports only Electron and the IPC contract",
  ],
])("rejects %s with %s", async (path, contents, rule) => {
  await write(path, contents);
  const { exitCode, report } = await check();
  expect(exitCode).toBe(1);
  expect(report).toContain(path);
  expect(report).toContain(rule);
});
