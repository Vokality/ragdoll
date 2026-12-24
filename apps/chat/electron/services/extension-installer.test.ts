import type {
  InstalledExtension,
  MarketplaceExtension,
} from "../../shared/extensions.js";
import { $ } from "bun";
import { expect, test } from "bun:test";
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  readdir,
  rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ExtensionInstaller,
  type ExtensionInstallerConfig,
} from "./extension-installer.js";
import {
  listDirectory,
  removeDirectory,
} from "../test-support/temporary-directory.js";

async function fixture(
  releaseId = "example",
  resolveRelease?: ExtensionInstallerConfig["releases"]["resolve"],
) {
  const root = await mkdtemp(join(tmpdir(), "ragdoll-installer-test-"));
  const path = join(root, "example");
  await mkdir(path);
  await writeFile(join(path, "version.txt"), "old");
  const original: InstalledExtension = {
    id: "example",
    name: "Example",
    description: "",
    version: "1.0.0",
    path,
    repoUrl: "https://github.com/example/example",
    installedAt: new Date(0).toISOString(),
  };
  const entries = new Map([[original.id, original]]);
  let rejectRestore = false;
  const catalog: MarketplaceExtension[] = [];
  const installer = new ExtensionInstaller({
    extensionsPath: root,
    repository: {
      get: async (id) => entries.get(id) ?? null,
      list: async () => [...entries.values()],
      delete: async (id) => {
        entries.delete(id);
      },
      set: async (entry) => {
        if (rejectRestore && entry.version === "1.0.0") {
          rejectRestore = false;
          throw new Error("Registry write failed");
        }
        entries.set(entry.id, entry);
      },
    },
    catalog: { list: async () => catalog },
    releases: {
      resolve:
        resolveRelease ??
        (async () => ({
          repoUrl: original.repoUrl,
          tag: "v2.0.0",
          downloadUrl:
            "https://github.com/example/example/releases/download/v2.0.0/package.tar.gz",
        })),
    },
    archives: {
      downloadAndExtract: async (_url, _archive, destination) => {
        await mkdir(destination, { recursive: true });
        await writeFile(join(destination, "version.txt"), "new");
        await writeFile(
          join(destination, "package.json"),
          JSON.stringify({
            name: "example",
            version: "2.0.0",
            ragdollExtension: {
              id: releaseId,
              canDisable: true,
              name: "Example",
              entry: "./dist/index.js",
              capabilities: ["tools"],
              requiredCapabilities: [],
              optionalCapabilities: [],
            },
          }),
        );
      },
    },
    reservedExtensionIds: ["notes"],
    createId: () => crypto.randomUUID(),
    now: () => 1,
    logger: console,
  });
  return {
    root,
    path,
    entries,
    original,
    catalog,
    installer,
    failRestore: () => {
      rejectRestore = true;
    },
    dispose: () => rm(root, { recursive: true, force: true }),
  };
}

test("an update cannot install a release with another extension id", async () => {
  const f = await fixture("different");
  try {
    const result = await f.installer.prepareUpdate("example", async () => {});
    if (!("success" in result)) throw new Error("Expected an invalid update");
    expect(result.error).toContain("different extension");
    expect(await readFile(join(f.path, "version.txt"), "utf8")).toBe("old");
    expect([...f.entries.keys()]).toEqual(["example"]);
    expect(await readdir(f.root)).toEqual(["example"]);
  } finally {
    await f.dispose();
  }
});

test("rollback retains its recovery copy when restoring the registry fails", async () => {
  const f = await fixture();
  try {
    const update = await f.installer.prepareUpdate("example", async () => {});
    if ("success" in update) throw new Error(update.error);
    expect(await readFile(join(f.path, "version.txt"), "utf8")).toBe("new");
    f.failRestore();
    await expect(update.rollback()).rejects.toThrow("Registry write failed");
    expect(
      (await readdir(f.root)).some((name) => name.startsWith(".update-")),
    ).toBe(true);
    await update.rollback();
    expect(f.entries.get("example")).toEqual(f.original);
    expect(await readFile(join(f.path, "version.txt"), "utf8")).toBe("old");
    expect(await readdir(f.root)).toEqual(["example"]);
    await expect(update.commit()).rejects.toThrow("settled");
  } finally {
    await f.dispose();
  }
});

test("install does not silently overwrite an existing extension", async () => {
  const f = await fixture();
  try {
    const result = await f.installer.installFromGitHub(f.original.repoUrl);
    if (result.success)
      throw new Error("Expected duplicate installation to fail");
    expect(result.error).toContain("already installed");
    expect(await readFile(join(f.path, "version.txt"), "utf8")).toBe("old");
    expect(f.entries.get("example")).toEqual(f.original);
  } finally {
    await f.dispose();
  }
});

test("committing an update keeps the new package and removes its recovery copy", async () => {
  const f = await fixture();
  try {
    const update = await f.installer.prepareUpdate("example", async () => {});
    if ("success" in update) throw new Error(update.error);
    await update.commit();
    expect(f.entries.get("example")?.version).toBe("2.0.0");
    expect(await readFile(join(f.path, "version.txt"), "utf8")).toBe("new");
    expect(await readdir(f.root)).toEqual(["example"]);
    await expect(update.rollback()).rejects.toThrow("settled");
  } finally {
    await f.dispose();
  }
});

test("checks independent releases concurrently and preserves installed extension order", async () => {
  type Release = Awaited<
    ReturnType<ExtensionInstallerConfig["releases"]["resolve"]>
  >;
  const first = Promise.withResolvers<Release>();
  const second = Promise.withResolvers<Release>();
  const requests: string[] = [];
  const f = await fixture("example", (repoUrl) => {
    requests.push(repoUrl);
    return repoUrl.endsWith("/second") ? second.promise : first.promise;
  });
  const secondUrl = "https://github.com/example/second";
  f.entries.set("second", { ...f.original, id: "second", repoUrl: secondUrl });
  const checks = f.installer.checkForUpdates();
  try {
    // repository.list is the only prerequisite; neither release depends on the other.
    await Promise.resolve();
    expect(requests).toEqual([f.original.repoUrl, secondUrl]);
    second.resolve({
      repoUrl: secondUrl,
      tag: "v3.0.0",
      downloadUrl: "https://example.com/second.tar.gz",
    });
    first.resolve({
      repoUrl: f.original.repoUrl,
      tag: "v2.0.0",
      downloadUrl: "https://example.com/first.tar.gz",
    });
    expect(await checks).toMatchObject([
      { extensionId: "example", latestVersion: "2.0.0", hasUpdate: true },
      { extensionId: "second", latestVersion: "3.0.0", hasUpdate: true },
    ]);
  } finally {
    first.resolve({
      repoUrl: f.original.repoUrl,
      tag: "v2.0.0",
      downloadUrl: "https://example.com/first.tar.gz",
    });
    second.resolve({
      repoUrl: secondUrl,
      tag: "v3.0.0",
      downloadUrl: "https://example.com/second.tar.gz",
    });
    await checks;
    await f.dispose();
  }
});

test("an update keeps the extension's stored data", async () => {
  const f = await fixture();
  try {
    await writeFile(join(f.path, "storage.json"), '{"notes":["keep"]}');
    const update = await f.installer.prepareUpdate("example", async () => {});
    if ("success" in update) throw new Error(update.error);
    await update.commit();
    expect(await readFile(join(f.path, "version.txt"), "utf8")).toBe("new");
    expect(await readFile(join(f.path, "storage.json"), "utf8")).toBe(
      '{"notes":["keep"]}',
    );
  } finally {
    await f.dispose();
  }
});

test("a package cannot claim a built-in extension id", async () => {
  const f = await fixture("notes");
  try {
    const result = await f.installer.installFromGitHub(f.original.repoUrl);
    expect(result).toMatchObject({ success: false });
    if (result.success) throw new Error("Expected a rejected install");
    expect(result.error).toContain("already built into Lumen");
    expect(await readdir(f.root)).toEqual(["example"]);
  } finally {
    await f.dispose();
  }
});

test("concurrent installs of one package leave the winner intact", async () => {
  const f = await fixture("fresh");
  try {
    const results = await Promise.all([
      f.installer.installFromGitHub(f.original.repoUrl),
      f.installer.installFromGitHub(f.original.repoUrl),
    ]);
    expect(results.map(({ success }) => success).sort()).toEqual([false, true]);
    expect([...f.entries.keys()].sort()).toEqual(["example", "fresh"]);
    expect(await readFile(join(f.root, "fresh", "version.txt"), "utf8")).toBe(
      "new",
    );
  } finally {
    await f.dispose();
  }
});

test("uninstall clears the registry entry when the directory is already gone", async () => {
  const f = await fixture();
  try {
    await rm(f.path, { recursive: true });
    expect(await f.installer.uninstall("example")).toEqual({ success: true });
    expect([...f.entries.keys()]).toEqual([]);
  } finally {
    await f.dispose();
  }
});

test("marketplace updates stay pinned and never fall back to an unreviewed GitHub release", async () => {
  const calls: string[] = [];
  const f = await fixture("example", async (url) => {
    calls.push(url);
    throw new Error("Offline");
  });
  try {
    const original = { ...f.original, marketplaceDigest: "0".repeat(64) };
    f.entries.set(original.id, original);
    f.entries.set("other", {
      ...f.original,
      id: "other",
      repoUrl: "https://github.com/example/other",
    });
    const checks = await f.installer.checkForUpdates();
    expect(checks[0]).toMatchObject({
      hasUpdate: false,
      error: "No longer listed in the marketplace.",
    });
    expect(calls).toEqual(["https://github.com/example/other"]);
    const listing: MarketplaceExtension = {
      id: "example",
      name: "Example",
      description: "Sample",
      repository: "example/example",
      asset: "ragdoll-example.tar.gz",
      version: "2.0.0",
      sha256: "a".repeat(64),
      minLumenVersion: "0.1.12",
      compatible: true,
      releaseNotes: "Update",
      category: "Productivity",
      featured: false,
      icon: false,
      preview: false,
      capabilities: ["tools"],
      requiredCapabilities: [],
      optionalCapabilities: [],
    };
    f.catalog.push(listing);
    expect(await f.installer.checkForUpdates()).toMatchObject([
      { hasUpdate: true, latestVersion: "2.0.0" },
      { hasUpdate: false, error: expect.any(String) },
    ]);
    const stale = await f.installer.prepareUpdate(
      original.id,
      async () => {},
      "b".repeat(64),
    );
    expect(stale).toMatchObject({ success: false });
    expect(f.entries.get(original.id)).toEqual(original);
    const update = await f.installer.prepareUpdate(
      original.id,
      async () => {},
      listing.sha256,
    );
    if ("success" in update) throw new Error(update.error);
    await update.commit();
    expect(f.entries.get(original.id)?.marketplaceDigest).toBe(listing.sha256);
    expect(calls.every((url) => url.endsWith("/other"))).toBe(true);
  } finally {
    await f.dispose();
  }
});
test("a direct install cannot inherit a former built-in's data or permissions", async () => {
  const f = await fixture("garden");
  try {
    const result = await f.installer.installFromGitHub(
      "https://github.com/example/unlisted",
    );
    expect(result).toMatchObject({
      success: false,
      error: expect.stringContaining("from Discover"),
    });
    expect(f.entries.has("garden")).toBe(false);
  } finally {
    await f.dispose();
  }
});

test("a start after an interrupted update keeps one working copy of each extension", async () => {
  const f = await fixture();
  try {
    const leave = (name: string) =>
      Bun.write(`${f.root}/${name}/version.txt`, name);
    // Stopped after the swap: the old copy is no longer needed.
    await leave("example.backup-1");
    // Stopped halfway through the swap: the old copy is the only one.
    await leave("garden.backup-2");
    // Stopped before the removal was recorded, and after.
    f.entries.set("habits", { ...f.original, id: "habits" });
    await leave("habits.uninstall-3");
    await leave("canvas.uninstall-4");
    await leave(".install-5");
    await leave(".update-6");
    await f.installer.recoverInterrupted();
    expect(await listDirectory(f.root)).toEqual([
      "example",
      "garden",
      "habits",
    ]);
    expect(await Bun.file(`${f.path}/version.txt`).text()).toBe("old");
  } finally {
    await f.dispose();
  }
});

const keptPackage = (version: string) =>
  JSON.stringify({
    name: "example",
    version,
    ragdollExtension: {
      id: "example",
      canDisable: true,
      name: "Example",
      entry: "./dist/index.js",
      capabilities: ["tools"],
      requiredCapabilities: [],
      optionalCapabilities: [],
    },
  });

/** Example 1.0.0 with saved data, and an update to 2.0.0 that is not settled. */
async function updating() {
  const f = await fixture();
  await Bun.write(`${f.path}/package.json`, keptPackage("1.0.0"));
  await Bun.write(`${f.path}/storage.json`, '{"notes":["keep"]}');
  const update = await f.installer.prepareUpdate("example", async () => {});
  if ("success" in update) throw new Error(update.error);
  return { ...f, update };
}

async function expectPreviousVersion(f: Awaited<ReturnType<typeof updating>>) {
  expect(await listDirectory(f.root)).toEqual(["example"]);
  expect(await Bun.file(`${f.path}/version.txt`).text()).toBe("old");
  expect(await Bun.file(`${f.path}/storage.json`).text()).toBe(
    '{"notes":["keep"]}',
  );
  expect(f.entries.get("example")).toEqual(f.original);
}

test("the next start finishes a rollback that could not move files", async () => {
  const f = await updating();
  try {
    await $`chmod 500 ${f.root}`;
    await expect(f.update.rollback()).rejects.toThrow();
    await $`chmod 700 ${f.root}`;
    await f.installer.recoverInterrupted();
    await expectPreviousVersion(f);
  } finally {
    await $`chmod 700 ${f.root}`;
    await f.dispose();
  }
});

test("the next start restores a version that is left only in the update's copy", async () => {
  const f = await updating();
  try {
    f.entries.set("example", f.original);
    await removeDirectory(f.path);
    await f.installer.recoverInterrupted();
    await expectPreviousVersion(f);
  } finally {
    await f.dispose();
  }
});

test("the next start keeps an update that was installed but not settled", async () => {
  const f = await updating();
  try {
    await f.installer.recoverInterrupted();
    expect(await listDirectory(f.root)).toEqual(["example"]);
    expect(await Bun.file(`${f.path}/version.txt`).text()).toBe("new");
    expect(f.entries.get("example")?.version).toBe("2.0.0");
  } finally {
    await f.dispose();
  }
});

test("a lost connection is explained without the raw error", async () => {
  for (const failure of [
    new DOMException("The operation timed out.", "TimeoutError"),
    new TypeError("fetch failed", { cause: new Error("ENOTFOUND") }),
  ]) {
    const f = await fixture("example", async () => {
      throw failure;
    });
    try {
      expect(
        await f.installer.installFromGitHub("https://github.com/a/b"),
      ).toMatchObject({
        success: false,
        error: expect.stringContaining("Check your internet connection"),
      });
    } finally {
      await f.dispose();
    }
  }
});
