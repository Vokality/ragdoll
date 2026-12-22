import { createHostContext } from "@vokality/ragdoll-extensions";
import { firstPartyIds } from "../../shared/first-party.js";
import { InstalledExtensionRepository } from "../infrastructure/installed-extension-repository.js";
import { ExtensionArchiveService } from "./extension-archive-service.js";
import { ExtensionCatalog, readCatalog } from "./extension-catalog.js";
import { ExtensionInstaller } from "./extension-installer.js";
import { installMarketplaceDefaults } from "./marketplace-defaults.js";
import { afterEach, describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { createExtensionPackageFileSystem } from "../infrastructure/extension-package-file-system.js";
import { ExtensionStorage } from "../infrastructure/extension-storage.js";
import {
  BUILT_IN_EXTENSIONS,
  RETIRED_BUILT_IN_IDS,
} from "../built-in-extensions.js";
import { ExtensionManager } from "./extension-manager.js";
import { ExtensionMessageBus } from "./extension-message-bus.js";
import { createHostSchedulerCapability } from "./host-scheduler-capability.js";
import { createHostTimersCapability } from "./host-timers-capability.js";

const roots: string[] = [];
let imports = 0;
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

async function writePackage(
  root: string,
  id: string,
  version: string,
  toolName: string,
): Promise<void> {
  const path = join(root, id);
  await mkdir(join(path, "dist"), { recursive: true });
  await writeFile(
    join(path, "package.json"),
    JSON.stringify({
      name: id,
      version,
      type: "module",
      ragdollExtension: {
        id,
        canDisable: true,
        name: id,
        entry: "./dist/index.js",
        capabilities: ["tools"],
        requiredCapabilities: [],
        optionalCapabilities: [],
      },
    }),
  );
  await writeFile(
    join(path, "dist", "index.js"),
    `export function createExtension() {
      return {
        manifest: { id: ${JSON.stringify(id)}, name: ${JSON.stringify(id)}, version: ${JSON.stringify(version)}, capabilities: ["tools"], requiredCapabilities: [], optionalCapabilities: [] },
        activate: () => ({
          tools: [{
            definition: { type: "function", function: { name: ${JSON.stringify(toolName)}, description: "probe", parameters: { type: "object", properties: {} } } },
            handler: async () => ({ success: true }),
          }],
        }),
      };
    }`,
  );
}

function createManager(
  root: string,
  disabledExtensions: string[] = [],
  repository?: InstalledExtensionRepository,
) {
  const errors: unknown[][] = [];
  const timers = createHostTimersCapability();
  const notes = BUILT_IN_EXTENSIONS.filter(
    ({ descriptor }) => descriptor.extensionId === "notes",
  );
  const manager = new ExtensionManager({
    retiredExtensionIds: RETIRED_BUILT_IN_IDS,
    packageRoots: [{ path: root, layout: "installed" }],
    builtInExtensions: repository ? BUILT_IN_EXTENSIONS : notes,
    verifyFirstParty: (id, version) =>
      repository?.isFirstParty(id, version) ?? Promise.resolve(false),
    signals: createHostContext(console.error).signals,
    fileSystem: createExtensionPackageFileSystem(),
    // Bun's module cache ignores the query string the host relies on under
    // Node, so import a uniquely named copy to stand in for it here.
    importModule: async (modulePath) => {
      const copy = `${modulePath}.${(imports += 1)}.mjs`;
      await writeFile(copy, await readFile(modulePath, "utf8"));
      return import(copy);
    },
    storage: new ExtensionStorage(root),
    messageBus: new ExtensionMessageBus(() => undefined),
    conversationEvents: { publish: async () => ({ eventId: "event-id" }) },
    logger: {
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: (...args) => errors.push(args),
    },
    timers,
    scheduler: createHostSchedulerCapability(timers),
    request: fetch,
    now: Date.now,
    hostData: {
      loadConfig: async () => null,
      saveConfig: async () => undefined,
      loadOAuthTokens: async () => null,
      saveOAuthTokens: async () => undefined,
      clearOAuthTokens: async () => undefined,
    },
    oauthRedirects: {
      createSession: async () => {
        throw new Error("OAuth redirect was not expected");
      },
      destroy: () => undefined,
    },
    disabledExtensions,
    openExternal: async () => {},
    events: {
      slotStateChanged: () => undefined,
      slotsChanged: () => undefined,
      viewsChanged: () => undefined,
      oauthConnected: () => undefined,
      oauthFailed: () => undefined,
    },
  });
  return { manager, errors };
}

const toolNames = (manager: ExtensionManager, extensionId: string) =>
  manager.getToolsForExtension(extensionId).map((tool) => tool.function.name);

describe("ExtensionManager user packages", () => {
  it("starts and loads healthy packages when another package is broken", async () => {
    const root = await mkdtemp(join(tmpdir(), "lumen-packages-"));
    roots.push(root);
    // Claims the id of a built-in extension.
    await writePackage(root, "notes", "1.0.0", "impostor_tool");
    await writePackage(root, "healthy", "1.0.0", "healthy_tool");
    const { manager, errors } = createManager(root);
    try {
      await manager.initialize();

      expect(toolNames(manager, "healthy")).toEqual(["healthy_tool"]);
      expect(toolNames(manager, "notes")).not.toContain("impostor_tool");
      expect(errors.length).toBeGreaterThan(0);
    } finally {
      await manager.destroy();
    }
  });

  it("blocks a package claiming a retired built-in ID before activation", async () => {
    const root = await mkdtemp(join(tmpdir(), "lumen-retired-"));
    roots.push(root);
    const id = "spotify";
    await writePackage(root, id, "1.0.0", "impostor_tool");
    const { manager } = createManager(root, [id]);
    try {
      await manager.initialize();
      expect(manager.getDisabledExtensions()).not.toContain(id);
      expect(
        manager.getDiscoveredExtensions().map((item) => item.id),
      ).not.toContain(id);
      expect(toolNames(manager, id)).toEqual([]);
      await expect(manager.loadPackage(id)).rejects.toThrow("retired built-in");
    } finally {
      await manager.destroy();
    }
  });

  it("runs the new code and metadata after a package is replaced on disk", async () => {
    const root = await mkdtemp(join(tmpdir(), "lumen-packages-"));
    roots.push(root);
    await writePackage(root, "demo", "1.0.0", "demo_v1");
    const { manager } = createManager(root);
    try {
      await manager.initialize();
      expect(toolNames(manager, "demo")).toEqual(["demo_v1"]);

      expect(await manager.unloadPackage("demo")).toBe(true);
      await writePackage(root, "demo", "2.0.0", "demo_v2");
      await manager.forgetPackage("demo");
      const results = await manager.discoverAndLoadPackages();

      expect(results).toMatchObject([{ extensionId: "demo", success: true }]);
      expect(toolNames(manager, "demo")).toEqual(["demo_v2"]);
    } finally {
      await manager.destroy();
    }
  });

  it("ignores saved disabled ids of extensions that no longer exist", async () => {
    const root = await mkdtemp(join(tmpdir(), "lumen-packages-"));
    roots.push(root);
    await writePackage(root, "demo", "1.0.0", "demo_tool");
    const { manager } = createManager(root, ["uninstalled"]);
    try {
      await manager.initialize();

      await manager.setDisabledExtensions(["uninstalled", "demo"]);

      expect(manager.getDisabledExtensions()).toEqual(["demo"]);
      expect(toolNames(manager, "demo")).toEqual([]);
    } finally {
      await manager.destroy();
    }
  });
});

it("migrates former built-ins offline, restores preferences, and respects removal on restart", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lumen-defaults-"));
  roots.push(dir);
  const root = join(dir, "extensions");
  const assets = join(import.meta.dir, "../../assets/marketplace");
  const { version } = z
    .object({ version: z.string() })
    .parse(await Bun.file(join(import.meta.dir, "../../package.json")).json());
  const repository = new InstalledExtensionRepository(
    join(dir, "registry.json"),
    root,
  );
  const blocked = async (): Promise<never> => {
    throw new Error("Unexpected network access");
  };
  const config = {
    extensionsPath: root,
    repository,
    releases: { resolve: blocked },
    catalog: { list: blocked },
    archives: new ExtensionArchiveService(blocked),
    reservedExtensionIds: [],
    now: Date.now,
    createId: () => crypto.randomUUID(),
    logger: console,
  };
  await mkdir(join(root, "garden"), { recursive: true });
  await writeFile(join(root, "garden", "storage.json"), '{"saved":"before"}');
  await installMarketplaceDefaults(config, assets, version);
  const installed = await repository.list();
  expect(installed.map((i) => i.id).sort()).toEqual([...firstPartyIds].sort());
  expect(
    installed.every((entry) => entry.marketplaceDigest?.length === 64),
  ).toBe(true);
  expect(
    await readFile(join(root, "garden", "storage.json"), "utf8"),
  ).toContain("before");
  const { manager, errors } = createManager(root, ["canvas"], repository);
  try {
    await manager.initialize();
    expect(errors).toEqual([]);
    expect(
      manager
        .getAllSlots()
        .map((s) => s.extensionId)
        .sort(),
    ).toEqual([
      "daily-briefing",
      "flash-cards",
      "garden",
      "habits",
      "notes",
      "pomodoro",
      "tasks",
      "tic-tac-toe",
      "weather-companion",
      "working-list",
    ]);
    expect(manager.getDisabledExtensions()).toEqual(["canvas"]);
    await manager.setDisabledExtensions([]);
    expect(manager.getAllSlots().map((s) => s.extensionId)).toContain("canvas");
    const habits = manager
      .getAllSlots()
      .find((slot) => slot.slotId === "habits.main");
    if (!habits) throw new Error("Missing habits card");
    await manager.executeSlotAction(habits, {
      actionType: "entry-submit",
      actionId: "new-habit",
      payload: "Read",
    });
    const panel = manager.getSlotState(habits)?.panel;
    const id = panel?.type === "list" ? panel.items?.[0]?.id : undefined;
    if (!id) throw new Error("Missing new habit");
    expect(
      await manager.executeTool("check_habit", { id, done: true }),
    ).toMatchObject({ success: true });
    expect(await manager.executeTool("get_garden", {})).toMatchObject({
      data: { growth: 1 },
    });
  } finally {
    await manager.destroy();
  }
  const installer = new ExtensionInstaller(config);
  expect(await installer.uninstall("canvas")).toEqual({ success: true });
  await installMarketplaceDefaults(config, assets, version);
  expect(await repository.get("canvas")).toBeNull();
  expect(await repository.list()).toHaveLength(7);
});

it("lists the extensions it can read when another needs a later Lumen", async () => {
  const { payload } = z
    .object({ payload: z.string() })
    .parse(
      await Bun.file(
        join(import.meta.dir, "../../assets/marketplace/catalog.json"),
      ).json(),
    );
  const current = readCatalog(payload);
  const [first, ...others] = current.entries;
  if (!first) throw new Error("Missing listings");
  const later = readCatalog(
    JSON.stringify({
      schemaVersion: 2,
      revision: current.revision,
      extensions: [
        { ...first, capabilities: [...first.capabilities, "holograms"] },
        ...others,
      ],
    }),
  );
  expect(later).toEqual({ revision: current.revision, entries: others });
  expect(() => readCatalog(JSON.stringify({ extensions: [] }))).toThrow();
});

it("rejects altered signed catalog metadata before listing or installing an extension", async () => {
  const data = await readFile(
    join(import.meta.dir, "../../assets/marketplace/catalog.json"),
    "utf8",
  );
  const catalog = new ExtensionCatalog(
    "0.1.12",
    async () => new Response(data.replace("Vokality/ragdoll", "other/repo")),
  );
  await expect(catalog.list()).rejects.toThrow("signature");
  const incompatible = new ExtensionCatalog(
    "0.0.1",
    async () => new Response(data),
  );
  expect(
    (await incompatible.list()).every((listing) => !listing.compatible),
  ).toBe(true);
});
