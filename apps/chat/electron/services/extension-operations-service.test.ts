import { expect, test } from "bun:test";
import { createInMemoryStorageRepository } from "../test-support/in-memory-storage-repository.js";
import { ExtensionOperationsService } from "./extension-operations-service.js";

type Manager = ConstructorParameters<typeof ExtensionOperationsService>[0];
type Installer = ConstructorParameters<typeof ExtensionOperationsService>[1];

const example = {
  id: "example",
  packageName: "example",
  name: "Example",
  description: "",
  canDisable: true,
  hasConfigSchema: false,
  hasOAuth: false,
};

const updated = {
  success: true as const,
  extensionId: "example",
  name: "Example",
  version: "2.0.0",
};

function fixture(
  overrides: Partial<Installer>,
  managerOverrides: Partial<Manager> = {},
  { isRunning = true } = {},
) {
  const calls: string[] = [];
  const saved: string[][] = [];
  const storage = createInMemoryStorageRepository();
  let disabled: string[] = [];
  const manager: Manager = {
    getAvailableExtensions: () => (isRunning ? [example] : []),
    getDiscoveredExtensions: () => [example],
    discoverAndLoadPackages: async () => [],
    unloadPackage: async (name) => {
      const wasRunning = isRunning;
      if (wasRunning) calls.push(`unload:${name}`);
      isRunning = false;
      return wasRunning;
    },
    loadPackage: async (name) => {
      calls.push(`load:${name}`);
      isRunning = true;
      return { success: true, extensionId: "example", packageName: name };
    },
    forgetPackage: async (name) => {
      calls.push(`forget:${name}`);
    },
    getDisabledExtensions: () => disabled,
    setDisabledExtensions: async (ids) => {
      disabled = [...ids];
    },
    ...managerOverrides,
  };
  const installer: Installer = {
    getMarketplace: async () => [],
    installFromMarketplace: async () => ({ success: false, error: "unused" }),
    installFromGitHub: async () => ({ success: false, error: "unused" }),
    uninstall: async () => ({ success: true }),
    getInstalledExtensions: async () => [],
    checkForUpdates: async () => [],
    prepareUpdate: async () => ({ success: false, error: "unused" }),
    ...overrides,
  };
  return {
    calls,
    saved,
    /** What the user does in Settings while something else is going on. */
    turn: (on: boolean) => void (isRunning = on),
    service: new ExtensionOperationsService(manager, installer, {
      update: async (recipe) => {
        const data = await storage.update(recipe);
        saved.push(data.settings.disabledExtensions);
        return data;
      },
    }),
  };
}

test("failed uninstall restores the previously loaded extension", async () => {
  for (const uninstall of [
    async () => ({ success: false as const, error: "missing" }),
    async () => {
      throw new Error("disk error");
    },
  ]) {
    const { service, calls } = fixture({ uninstall });
    expect((await service.uninstall("example")).success).toBe(false);
    expect(calls).toEqual(["unload:example", "load:example"]);
  }
});

test("an extension stops only once its update is ready, and starts again if that fails", async () => {
  for (const [stops, expected] of [
    [false, []],
    [true, ["unload:example", "load:example"]],
  ] as const) {
    const { service, calls } = fixture({
      prepareUpdate: async (_id, stopExtension) => {
        if (stops) await stopExtension();
        throw new Error("Cannot create backup");
      },
    });
    expect(await service.update("example")).toEqual({
      success: false,
      error: "Cannot create backup",
    });
    expect(calls).toEqual([...expected]);
  }
});

test("successful uninstall stays unloaded, even while the extension is still starting", async () => {
  for (const isStarting of [false, true]) {
    const { service, calls } = fixture(
      {},
      isStarting ? { getAvailableExtensions: () => [] } : {},
    );
    expect(await service.uninstall("example")).toEqual({ success: true });
    expect(calls).toEqual(["unload:example", "forget:example"]);
  }
});

test("removing an extension waits for its update to end", async () => {
  const downloaded = Promise.withResolvers<void>();
  const steps: string[] = [];
  const { service } = fixture({
    prepareUpdate: async () => {
      await downloaded.promise;
      return {
        result: updated,
        commit: async () => void steps.push("updated"),
        rollback: async () => {},
      };
    },
    uninstall: async () => {
      steps.push("removed");
      return { success: true };
    },
  });
  const update = service.update("example");
  const removal = service.uninstall("example");
  await Bun.sleep(1);
  expect(steps).toEqual([]);
  downloaded.resolve();
  expect(await update).toEqual(updated);
  expect(await removal).toEqual({ success: true });
  expect(steps).toEqual(["updated", "removed"]);
});

test("uninstalling a disabled extension removes it from the saved disabled list", async () => {
  const { service, calls, saved } = fixture({}, {}, { isRunning: false });
  await service.setDisabled(["example", "other"]);

  expect(await service.uninstall("example")).toEqual({ success: true });

  expect(calls).toEqual(["forget:example"]);
  expect(saved.at(-1)).toEqual(["other"]);
});

test("an extension that is off, or switched off during the download, updates without starting", async () => {
  for (const isRunning of [false, true]) {
    const settled: string[] = [];
    const { service, calls, turn } = fixture(
      {
        prepareUpdate: async (_id, stop) => {
          turn(false);
          await stop();
          return {
            result: updated,
            commit: async () => void settled.push("commit"),
            rollback: async () => void settled.push("rollback"),
          };
        },
      },
      {},
      { isRunning },
    );
    expect(await service.update("example")).toEqual(updated);
    expect(settled).toEqual(["commit"]);
    expect(calls).toEqual(["forget:example"]);
  }
});

test("an extension switched on during the download stops for its update", async () => {
  const { service, calls, turn } = fixture(
    {
      prepareUpdate: async (_id, stop) => {
        turn(true);
        await stop();
        return {
          result: updated,
          commit: async () => {},
          rollback: async () => {},
        };
      },
    },
    {
      discoverAndLoadPackages: async () => [
        { success: true, extensionId: "example", packageName: "example" },
      ],
    },
    { isRunning: false },
  );
  expect(await service.update("example")).toEqual(updated);
  expect(calls).toEqual(["unload:example", "forget:example"]);
});

test("a failed rollback is reported instead of rejecting the request", async () => {
  const { service } = fixture({
    prepareUpdate: async (_id, stop) => {
      await stop();
      return {
        result: updated,
        commit: async () => {},
        rollback: async () => {
          throw new Error("disk full");
        },
      };
    },
  });

  const result = await service.update("example");

  expect(result.success).toBe(false);
  if (result.success) throw new Error("Expected a failed update");
  expect(result.error).toContain("disk full");
});

test("an install the host cannot activate is removed again", async () => {
  const removed: string[] = [];
  const { service } = fixture(
    {
      getMarketplace: async () => [],
      installFromMarketplace: async () => ({ success: false, error: "unused" }),
      installFromGitHub: async () => ({
        success: true,
        extensionId: "example",
        name: "Example",
        version: "1.0.0",
      }),
      uninstall: async (id) => {
        removed.push(id);
        return { success: true };
      },
    },
    {
      discoverAndLoadPackages: async () => {
        throw new Error("duplicate id");
      },
    },
  );

  expect(await service.install("https://github.com/example/example")).toEqual({
    success: false,
    error: "duplicate id",
  });
  expect(removed).toEqual(["example"]);
});
