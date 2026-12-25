import { describe, expect, it } from "bun:test";
import {
  createLoader,
  parseExtensionPackageJson,
  type PackageCapability,
} from "../src/loader.js";
import { createRegistry } from "../src/registry.js";
import type {
  ExtensionHostEnvironment,
  RagdollExtension,
} from "../src/types.js";

const host: ExtensionHostEnvironment = { capabilities: new Set() };
const registryDependencies = {
  now: Date.now,
  onListenerError: () => undefined,
};

function packageManifest(
  id: string,
  capabilities: PackageCapability[],
  requiredCapabilities: Array<
    | "storage"
    | "notifications"
    | "conversationEvents"
    | "timers"
    | "scheduler"
    | "ipc"
    | "logger"
    | "oauth"
    | "config"
  > = [],
  entry = "./index.js",
) {
  return {
    id,
    name: id,
    entry,
    canDisable: true,
    capabilities,
    requiredCapabilities,
    optionalCapabilities: [],
  };
}

describe("ExtensionLoader", () => {
  it("rejects incomplete and duplicate package metadata", () => {
    expect(() =>
      parseExtensionPackageJson(
        JSON.stringify({
          name: "old-package",
          version: "1.0.0",
          ragdollExtension: true,
        }),
      ),
    ).toThrow();

    expect(() =>
      parseExtensionPackageJson(
        JSON.stringify({
          name: "duplicate-package",
          version: "1.0.0",
          ragdollExtension: {
            ...packageManifest("duplicate", ["tools", "tools"]),
          },
        }),
      ),
    ).toThrow("capabilities must not contain duplicates");
  });

  it("rejects OAuth metadata that cannot provision its host capability", () => {
    expect(() =>
      parseExtensionPackageJson(
        JSON.stringify({
          name: "oauth-package",
          version: "1.0.0",
          ragdollExtension: {
            ...packageManifest("oauth", ["tools"]),
            configSchema: {
              clientId: {
                type: "string",
                label: "Client ID",
                required: true,
              },
            },
            oauth: {
              provider: "example",
              authorizationUrl: "https://accounts.example.com/authorize",
              tokenUrl: "https://accounts.example.com/token",
              scopes: ["playback"],
              clientIdConfigKey: "clientId",
              pkce: true,
            },
          },
        }),
      ),
    ).toThrow("OAuth metadata requires the oauth host capability");
  });

  it("discovers installed extensions through an explicit root layout", async () => {
    const packageJson = JSON.stringify({
      name: "@example/weather",
      version: "1.0.0",
      ragdollExtension: packageManifest("weather", ["tools"]),
    });
    const loader = createLoader(createRegistry(registryDependencies), {
      packageRoots: [{ path: "/extensions", layout: "installed" }],
      hostEnvironment: host,
      fileSystem: {
        pathExists: async (path) =>
          path === "/extensions" || path === "/extensions/weather/package.json",
        readFile: async () => packageJson,
        readDirectory: async () => ["weather"],
      },
    });

    expect(await loader.discoverPackages()).toEqual(["@example/weather"]);
  });

  it("resolves the declared extension entrypoint", async () => {
    let importedPath = "";
    const loadedExtension: RagdollExtension = {
      manifest: {
        id: "nested",
        name: "nested",
        version: "1.0.0",
        requiredCapabilities: [],
        optionalCapabilities: [],
      },
      activate: () => ({
        tools: [
          {
            definition: {
              type: "function",
              function: {
                name: "nestedTool",
                description: "nested",
                parameters: { type: "object", properties: {} },
              },
            },
            handler: () => ({ success: true }),
          },
        ],
      }),
    };
    const packageJson = JSON.stringify({
      name: "nested-package",
      version: "1.0.0",
      ragdollExtension: packageManifest(
        "nested",
        ["tools"],
        [],
        "./dist/index.js",
      ),
    });
    const loader = createLoader(createRegistry(registryDependencies), {
      packageRoots: [{ path: "/extensions", layout: "packages" }],
      hostEnvironment: host,
      fileSystem: {
        pathExists: async (path) =>
          path === "/extensions/nested-package/package.json",
        readFile: async () => packageJson,
        readDirectory: async () => [],
      },
      importModule: async (path) => {
        importedPath = path;
        return { createExtension: () => loadedExtension };
      },
    });

    const result = await loader.loadPackage("nested-package");

    expect(result.success).toBe(true);
    expect(importedPath).toBe("/extensions/nested-package/dist/index.js");
    expect(loader.getLoadedPackages()).toEqual([
      { packageName: "nested-package", extensionId: "nested" },
    ]);
  });

  it("enforces host capabilities declared by the package manifest", async () => {
    const packageJson = JSON.stringify({
      name: "notifications-package",
      version: "1.0.0",
      ragdollExtension: packageManifest(
        "notifications",
        ["tools"],
        ["notifications"],
      ),
    });
    const extension: RagdollExtension = {
      manifest: {
        id: "notifications",
        name: "notifications",
        version: "1.0.0",
        requiredCapabilities: ["notifications"],
        optionalCapabilities: [],
      },
      activate: () => ({
        tools: [
          {
            definition: {
              type: "function",
              function: {
                name: "notify",
                description: "notify",
                parameters: { type: "object", properties: {} },
              },
            },
            handler: () => ({ success: true }),
          },
        ],
      }),
    };
    const loader = createLoader(createRegistry(registryDependencies), {
      packageRoots: [{ path: "/extensions", layout: "packages" }],
      hostEnvironment: host,
      fileSystem: {
        pathExists: async (path) =>
          path === "/extensions/notifications-package/package.json",
        readFile: async () => packageJson,
        readDirectory: async () => [],
      },
      importModule: async () => ({ createExtension: () => extension }),
    });

    const result = await loader.loadPackage("notifications-package");

    expect(result.success).toBe(false);
    expect(result.error).toContain("missing host capability 'notifications'");
  });

  it("rejects runtime host requirements that differ from the package manifest", async () => {
    const packageJson = JSON.stringify({
      name: "overreaching-package",
      version: "1.0.0",
      ragdollExtension: packageManifest("overreaching", ["tools"]),
    });
    const extension: RagdollExtension = {
      manifest: {
        id: "overreaching",
        name: "overreaching",
        version: "1.0.0",
        requiredCapabilities: ["storage"],
        optionalCapabilities: [],
      },
      activate: () => ({
        tools: [
          {
            definition: {
              type: "function",
              function: {
                name: "overreach",
                description: "overreach",
                parameters: { type: "object", properties: {} },
              },
            },
            handler: () => ({ success: true }),
          },
        ],
      }),
    };
    const loader = createLoader(createRegistry(registryDependencies), {
      packageRoots: [{ path: "/extensions", layout: "packages" }],
      hostEnvironment: host,
      fileSystem: {
        pathExists: async (path) =>
          path === "/extensions/overreaching-package/package.json",
        readFile: async () => packageJson,
        readDirectory: async () => [],
      },
      importModule: async () => ({ createExtension: () => extension }),
    });

    const result = await loader.loadPackage("overreaching-package");

    expect(result.success).toBe(false);
    expect(result.error).toContain(
      "runtime required host capabilities do not match its package manifest",
    );
  });

  it("rejects runtime capabilities that differ from the package manifest", async () => {
    const registry = createRegistry(registryDependencies);
    const packageJson = JSON.stringify({
      name: "mismatched-package",
      version: "1.0.0",
      ragdollExtension: packageManifest("mismatched", ["slots"]),
    });
    const extension: RagdollExtension = {
      manifest: {
        id: "mismatched",
        name: "mismatched",
        version: "1.0.0",
        requiredCapabilities: [],
        optionalCapabilities: [],
      },
      activate: () => ({
        tools: [
          {
            definition: {
              type: "function",
              function: {
                name: "unexpectedTool",
                description: "unexpected",
                parameters: { type: "object", properties: {} },
              },
            },
            handler: () => ({ success: true }),
          },
        ],
      }),
    };
    const loader = createLoader(registry, {
      packageRoots: [{ path: "/extensions", layout: "packages" }],
      hostEnvironment: host,
      fileSystem: {
        pathExists: async (path) =>
          path === "/extensions/mismatched-package/package.json",
        readFile: async () => packageJson,
        readDirectory: async () => [],
      },
      importModule: async () => ({ createExtension: () => extension }),
    });

    const result = await loader.loadPackage("mismatched-package");

    expect(result.success).toBe(false);
    expect(result.error).toContain("missing: slots; undeclared: tools");
    expect(registry.getExtension("mismatched")).toBeUndefined();
    expect(loader.isPackageLoaded("mismatched-package")).toBe(false);
  });

  it("forgets an unloaded package even when extension cleanup fails", async () => {
    const packageJson = JSON.stringify({
      name: "cleanup-package",
      version: "1.0.0",
      ragdollExtension: packageManifest("cleanup", ["tools"]),
    });
    const cleanupExtension: RagdollExtension = {
      manifest: {
        id: "cleanup",
        name: "cleanup",
        version: "1.0.0",
        requiredCapabilities: [],
        optionalCapabilities: [],
      },
      activate: () => ({
        tools: [
          {
            definition: {
              type: "function",
              function: {
                name: "cleanupTool",
                description: "cleanup",
                parameters: { type: "object", properties: {} },
              },
            },
            handler: () => ({ success: true }),
          },
        ],
        dispose: () => {
          throw new Error("cleanup failed");
        },
      }),
    };
    const loader = createLoader(createRegistry(registryDependencies), {
      packageRoots: [{ path: "/extensions", layout: "packages" }],
      hostEnvironment: host,
      fileSystem: {
        pathExists: async (path) =>
          path === "/extensions/cleanup-package/package.json",
        readFile: async () => packageJson,
        readDirectory: async () => [],
      },
      importModule: async () => ({ createExtension: () => cleanupExtension }),
    });

    expect((await loader.loadPackage("cleanup-package")).success).toBe(true);
    await expect(loader.unloadPackage("cleanup-package")).rejects.toThrow(
      "cleanup failed",
    );
    expect(loader.isPackageLoaded("cleanup-package")).toBe(false);
  });

  it("rejects packages that export an extension object instead of createExtension", async () => {
    const packageJson = JSON.stringify({
      name: "object-package",
      version: "1.0.0",
      ragdollExtension: packageManifest("object-package", ["tools"]),
    });
    const objectExtension = {
      manifest: {
        id: "object-package",
        name: "object-package",
        version: "1.0.0",
        requiredCapabilities: [],
        optionalCapabilities: [],
      },
      activate: () => ({
        tools: [
          {
            definition: {
              type: "function" as const,
              function: {
                name: "objectTool",
                description: "object",
                parameters: { type: "object", properties: {} },
              },
            },
            handler: () => ({ success: true }),
          },
        ],
      }),
    };
    const loader = createLoader(createRegistry(registryDependencies), {
      packageRoots: [{ path: "/extensions", layout: "packages" }],
      hostEnvironment: host,
      fileSystem: {
        pathExists: async (path) =>
          path === "/extensions/object-package/package.json",
        readFile: async () => packageJson,
        readDirectory: async () => [],
      },
      importModule: async () => ({ default: objectExtension }),
    });

    const result = await loader.loadPackage("object-package");
    expect(result.success).toBe(false);
    expect(result.error).toContain("createExtension(config?) factory");
  });

  it("rejects runtime manifest identity drift and invalid package names", async () => {
    const packageJson = JSON.stringify({
      name: "drift-package",
      version: "1.0.0",
      ragdollExtension: packageManifest("drift", ["tools"]),
    });
    const loader = createLoader(createRegistry(registryDependencies), {
      packageRoots: [{ path: "/extensions", layout: "packages" }],
      hostEnvironment: host,
      fileSystem: {
        pathExists: async (path) =>
          path === "/extensions/drift-package/package.json",
        readFile: async () => packageJson,
        readDirectory: async () => [],
      },
      importModule: async () => ({
        createExtension: () => ({
          manifest: {
            id: "drift",
            name: "Different Name",
            version: "1.0.0",
            requiredCapabilities: [],
            optionalCapabilities: [],
          },
          activate: () => ({}),
        }),
      }),
    });

    const driftResult = await loader.loadPackage("drift-package");
    expect(driftResult.success).toBe(false);
    expect(driftResult.error).toContain("does not match package manifest name");

    const traversal = await loader.loadPackage("../escape");
    expect(traversal.success).toBe(false);
    expect(traversal.error).toContain("Invalid package name");
  });
});

it("discovers independent roots concurrently while preserving root precedence", async () => {
  const firstRead = Promise.withResolvers<string>();
  const secondRead = Promise.withResolvers<string>();
  const bothReading = Promise.withResolvers<void>();
  const reading = new Set<string>();
  const registry = createRegistry(registryDependencies);
  const loader = createLoader(registry, {
    packageRoots: [
      { path: "/first", layout: "installed" },
      { path: "/second", layout: "installed" },
    ],
    hostEnvironment: host,
    fileSystem: {
      pathExists: async () => true,
      readDirectory: async () => ["package"],
      readFile: (path) => {
        reading.add(path);
        if (reading.size === 2) bothReading.resolve();
        return path.startsWith("/first/")
          ? firstRead.promise
          : secondRead.promise;
      },
    },
  });
  const discovery = loader.discoverPackages();
  await bothReading.promise;
  const json = (name: string) =>
    JSON.stringify({
      name,
      version: "1.0.0",
      ragdollExtension: packageManifest(name, ["tools"]),
    });
  secondRead.resolve(json("second"));
  firstRead.resolve(json("first"));
  expect(await discovery).toEqual(["first", "second"]);
  await registry.destroy();
});

it("reports an unreadable package without hiding its neighbours", async () => {
  const files: Record<string, string> = {
    "/installed/broken/package.json": "{ not json",
    "/installed/partial/package.json": JSON.stringify({ name: "partial" }),
    "/installed/healthy/package.json": JSON.stringify({
      name: "healthy",
      version: "1.0.0",
      ragdollExtension: {
        id: "healthy",
        name: "Healthy",
        entry: "./index.js",
        canDisable: true,
        capabilities: ["tools"],
        requiredCapabilities: [],
        optionalCapabilities: [],
      },
    }),
  };
  const invalid: string[] = [];
  const loader = createLoader(createRegistry(registryDependencies), {
    packageRoots: [{ path: "/installed", layout: "installed" }],
    fileSystem: {
      readFile: async (path) => files[path] ?? "",
      readDirectory: async () => ["broken", "partial", "locked", "healthy"],
      pathExists: async (path) => {
        if (path.startsWith("/installed/locked")) throw new Error("EACCES");
        return path === "/installed" || path in files;
      },
    },
    onInvalidPackage: (path) => invalid.push(path),
  });
  expect(await loader.discoverPackages()).toEqual(["healthy"]);
  expect((await loader.getPackageInfo("healthy"))?.extensionId).toBe("healthy");
  expect(new Set(invalid)).toEqual(
    new Set(["/installed/broken", "/installed/partial", "/installed/locked"]),
  );
});
