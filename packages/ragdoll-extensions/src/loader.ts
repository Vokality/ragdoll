/**
 * Extension Loader - Discovers and loads extensions from package directories.
 *
 * Extension packages:
 * 1. Declare a `ragdollExtension` object in package.json (id, entry, capabilities,
 *    required/optional host capabilities, and config/OAuth schemas when applicable)
 * 2. Export a `createExtension(config?)` factory. The loader does not accept a
 *    bare extension object; register those objects through the registry instead.
 *
 * @example
 * ```ts
 * const loader = createLoader(registry, {
 *   packageRoots: [{ path: extensionsDirectory, layout: "installed" }],
 *   fileSystem: hostFileSystem,
 *   hostEnvironment,
 * });
 *
 * // Discover and load all extensions
 * const loaded = await loader.discoverAndLoad();
 * console.log(`Loaded ${loaded.length} extensions`);
 *
 * // Or load a specific package
 * await loader.loadPackage("@example/my-extension");
 * ```
 */

import type { ExtensionRegistry } from "./registry.js";
import { HOST_CAPABILITY_FIELDS } from "./types/host-environment.js";
import { z } from "zod";
import {
  ConfigSchemaSchema,
  OAuthConfigSchema,
  type ConfigSchema,
  type OAuthConfig,
} from "./types/config-schema.js";
import type {
  ExtensionContributionMetadata,
  ExtensionHostEnvironment,
  ExtensionManifest,
  RegisterOptions,
  RegistryCapabilityEvent,
  RagdollExtension,
  ExtensionHostCapability,
} from "./types.js";

// =============================================================================
// Types
// =============================================================================

/** What a package may declare that it contributes. */
export const PACKAGE_CAPABILITIES = [
  "tools",
  "slots",
  "services",
  "stateChannels",
  "views",
  "references",
] as const;
export type PackageCapability = (typeof PACKAGE_CAPABILITIES)[number];

/** Describe how a declaration differs from what the extension registered. */
export function capabilityMismatch(
  declared: readonly PackageCapability[],
  contribution: ExtensionContributionMetadata,
): string | null {
  const actual = PACKAGE_CAPABILITIES.filter(
    (capability) => contribution[capability].length > 0,
  );
  const missing = declared.filter((capability) => !actual.includes(capability));
  const undeclared = actual.filter(
    (capability) => !declared.includes(capability),
  );
  if (missing.length === 0 && undeclared.length === 0) return null;
  return `missing: ${missing.join(", ") || "none"}; undeclared: ${undeclared.join(", ") || "none"}`;
}

/**
 * Extended ragdollExtension field in package.json
 */
export interface ExtensionPackageManifest {
  id: string;
  name: string;
  description?: string;
  entry: string;
  canDisable: boolean;
  capabilities: PackageCapability[];
  requiredCapabilities: ExtensionHostCapability[];
  optionalCapabilities: ExtensionHostCapability[];
  configSchema?: ConfigSchema;
  oauth?: OAuthConfig;
}

const ExtensionPackageManifestSchema: z.ZodType<ExtensionPackageManifest> = z
  .strictObject({
    id: z.string().regex(/^[a-z0-9][a-z0-9._-]*$/),
    name: z.string().min(1),
    description: z.string().optional(),
    entry: z
      .string()
      .min(1)
      .refine(
        (entry) =>
          !entry.startsWith("/") &&
          !entry.startsWith("\\") &&
          !entry.split(/[\\/]/).includes(".."),
        "entry must stay within the extension package",
      ),
    canDisable: z.boolean(),
    capabilities: z
      .array(z.enum(PACKAGE_CAPABILITIES))
      .refine((values) => new Set(values).size === values.length, {
        message: "capabilities must not contain duplicates",
      }),
    requiredCapabilities: z
      .array(z.enum(HOST_CAPABILITY_FIELDS))
      .refine((values) => new Set(values).size === values.length, {
        message: "requiredCapabilities must not contain duplicates",
      }),
    optionalCapabilities: z
      .array(z.enum(HOST_CAPABILITY_FIELDS))
      .refine((values) => new Set(values).size === values.length, {
        message: "optionalCapabilities must not contain duplicates",
      }),
    configSchema: ConfigSchemaSchema.optional(),
    oauth: OAuthConfigSchema.optional(),
  })
  .superRefine((manifest, context) => {
    const optionalCapabilities = new Set(manifest.optionalCapabilities);
    const duplicateCapability = manifest.requiredCapabilities.find(
      (capability) => optionalCapabilities.has(capability),
    );
    if (duplicateCapability) {
      context.addIssue({
        code: "custom",
        path: ["optionalCapabilities"],
        message: `Capability '${duplicateCapability}' cannot be both required and optional`,
      });
    }
    if (!manifest.oauth) return;
    if (!manifest.requiredCapabilities.includes("oauth")) {
      context.addIssue({
        code: "custom",
        path: ["requiredCapabilities"],
        message: "OAuth metadata requires the oauth host capability",
      });
    }
    const clientIdField =
      manifest.configSchema?.[manifest.oauth.clientIdConfigKey];
    if (!clientIdField || clientIdField.type !== "string") {
      context.addIssue({
        code: "custom",
        path: ["oauth", "clientIdConfigKey"],
        message: "OAuth clientIdConfigKey must reference a string config field",
      });
    }
  });

const ExtensionPackageJsonSchema = z.object({
  name: z.string().min(1),
  version: z.string().min(1),
  description: z.string().optional(),
  ragdollExtension: ExtensionPackageManifestSchema.optional(),
});

/**
 * Metadata from a package.json that identifies a ragdoll extension
 */
export interface ExtensionPackageJson {
  name: string;
  version: string;
  description?: string;
  ragdollExtension?: ExtensionPackageManifest;
}

export function parseExtensionPackageJson(
  content: string,
): ExtensionPackageJson {
  return ExtensionPackageJsonSchema.parse(JSON.parse(content));
}

/**
 * Parsed extension package info (includes config/oauth requirements)
 */
export interface ExtensionPackageDescriptor {
  packageName: string;
  extensionId: string;
  name: string;
  description?: string;
  version: string;
  canDisable: boolean;
  capabilities: ExtensionPackageManifest["capabilities"];
  configSchema?: ExtensionPackageManifest["configSchema"];
  oauth?: ExtensionPackageManifest["oauth"];
  requiredCapabilities: ExtensionHostCapability[];
  optionalCapabilities: ExtensionHostCapability[];
}

export interface ExtensionPackageInfo extends ExtensionPackageDescriptor {
  packagePath: string;
}

export function createExtensionPackageDescriptor(
  packageJson: ExtensionPackageJson,
): ExtensionPackageDescriptor | null {
  const manifest = packageJson.ragdollExtension;
  if (!manifest) return null;

  return {
    packageName: packageJson.name,
    extensionId: manifest.id,
    name: manifest.name,
    description: manifest.description,
    version: packageJson.version,
    canDisable: manifest.canDisable,
    capabilities: manifest.capabilities,
    configSchema: manifest.configSchema,
    oauth: manifest.oauth,
    requiredCapabilities: manifest.requiredCapabilities,
    optionalCapabilities: manifest.optionalCapabilities,
  };
}

export function wrapExtensionWithPackageManifest(
  extension: RagdollExtension,
  packageMetadata: Pick<
    ExtensionManifest,
    | "id"
    | "name"
    | "version"
    | "description"
    | "requiredCapabilities"
    | "optionalCapabilities"
  >,
): RagdollExtension {
  if (extension.manifest.id !== packageMetadata.id) {
    throw new Error(
      `Extension runtime manifest id '${extension.manifest.id}' does not match package manifest id '${packageMetadata.id}'.`,
    );
  }
  if (extension.manifest.name !== packageMetadata.name) {
    throw new Error(
      `Extension '${packageMetadata.id}' runtime manifest name '${extension.manifest.name}' does not match package manifest name '${packageMetadata.name}'.`,
    );
  }
  if (extension.manifest.version !== packageMetadata.version) {
    throw new Error(
      `Extension '${packageMetadata.id}' runtime manifest version '${extension.manifest.version}' does not match package manifest version '${packageMetadata.version}'.`,
    );
  }
  const runtimeRequired = extension.manifest.requiredCapabilities;
  const packageRequired = packageMetadata.requiredCapabilities;
  assertMatchingHostCapabilities(
    extension.manifest.id,
    "required",
    runtimeRequired,
    packageRequired,
  );
  const runtimeOptional = extension.manifest.optionalCapabilities;
  const packageOptional = packageMetadata.optionalCapabilities;
  assertMatchingHostCapabilities(
    extension.manifest.id,
    "optional",
    runtimeOptional,
    packageOptional,
  );

  return {
    manifest: {
      ...extension.manifest,
      ...packageMetadata,
      requiredCapabilities: packageRequired,
      optionalCapabilities: packageOptional,
    },
    activate: extension.activate.bind(extension),
    deactivate: extension.deactivate?.bind(extension),
  };
}

function assertMatchingHostCapabilities(
  extensionId: string,
  kind: "required" | "optional",
  runtimeCapabilities: ReadonlyArray<ExtensionHostCapability>,
  packageCapabilities: ReadonlyArray<ExtensionHostCapability>,
): void {
  const runtime = [...runtimeCapabilities].sort();
  const packageManifest = [...packageCapabilities].sort();
  if (
    runtime.length !== packageManifest.length ||
    runtime.some((capability, index) => capability !== packageManifest[index])
  ) {
    throw new Error(
      `Extension '${extensionId}' runtime ${kind} host capabilities do not match its package manifest`,
    );
  }
}

/**
 * Result of loading an extension package
 */
export interface LoadResult {
  packageName: string;
  extensionId: string;
  success: boolean;
  error?: string;
  /** Package info including config/oauth requirements */
  packageInfo?: ExtensionPackageDescriptor;
}

/**
 * Configuration for the extension loader
 */
export interface ExtensionLoaderConfig {
  /**
   * Package roots to search. The host decides whether these are an installed
   * dependency tree, a user extension directory, or another package store.
   */
  packageRoots: ExtensionPackageRoot[];

  /**
   * Filesystem adapter supplied by the host runtime.
   */
  fileSystem: {
    readFile(path: string): Promise<string>;
    readDirectory(path: string): Promise<string[]>;
    pathExists(path: string): Promise<boolean>;
  };

  /**
   * Turn a package entry into its module exports. A host that runs packages
   * elsewhere returns a stand-in described by the package manifest.
   * Defaults to using dynamic import().
   */
  importModule?: ImportExtensionModule;

  /**
   * Called for a directory that looks like a package but cannot be read as one.
   * The other packages are still discovered.
   */
  onInvalidPackage?: (packagePath: string, error: unknown) => void;

  /**
   * Whether to continue loading other extensions if one fails.
   * Defaults to true.
   */
  continueOnError?: boolean;

  /**
   * Default options to pass when registering extensions (aside from host).
   */
  registerOptions?: Omit<RegisterOptions, "host">;

  /**
   * Static host environment to provide to every extension.
   */
  hostEnvironment?: ExtensionHostEnvironment;

  /**
   * Resolve a host environment for a specific extension manifest.
   */
  getHostEnvironment?: (
    manifest: ExtensionManifest,
  ) => ExtensionHostEnvironment;

  /**
   * Called whenever an extension contribution is fully registered.
   */
  onContributionLoaded?: (metadata: ExtensionContributionMetadata) => void;

  /**
   * Called whenever a capability is registered with the registry.
   */
  onCapabilityRegistered?: (event: RegistryCapabilityEvent) => void;
}

export interface ExtensionPackageRoot {
  path: string;
  layout: "packages" | "installed";
}

/**
 * Module exports from an extension package
 */
export interface ExtensionModuleExports {
  createExtension?: (config?: Record<string, unknown>) => RagdollExtension;
}

export type ImportExtensionModule = (
  modulePath: string,
  manifest: ExtensionManifest,
  packagePath: string,
) => Promise<unknown>;

type NormalizedLoaderConfig = {
  packageRoots: ExtensionPackageRoot[];
  readFile: (path: string) => Promise<string>;
  readDirectory: (path: string) => Promise<string[]>;
  pathExists: (path: string) => Promise<boolean>;
  importModule: ImportExtensionModule;
  onInvalidPackage: (packagePath: string, error: unknown) => void;
  continueOnError: boolean;
  registerOptions: Omit<RegisterOptions, "host">;
  hostEnvironment?: ExtensionHostEnvironment;
  getHostEnvironment?: (
    manifest: ExtensionManifest,
  ) => ExtensionHostEnvironment;
  onContributionLoaded?: (metadata: ExtensionContributionMetadata) => void;
  onCapabilityRegistered?: (event: RegistryCapabilityEvent) => void;
};

async function defaultImportModule(modulePath: string): Promise<unknown> {
  // eslint-disable-next-line react-doctor/no-dynamic-import-path -- Host-discovered extension entries are runtime modules, not application bundle chunks.
  return import(modulePath);
}

// =============================================================================
// Extension Loader
// =============================================================================

/**
 * Discovers and loads Ragdoll extension packages through host-provided adapters.
 */
export class ExtensionLoader {
  private registry: ExtensionRegistry;
  private config: NormalizedLoaderConfig;
  private loadedPackages: Map<string, string> = new Map(); // packageName -> extensionId
  private packageInfoCache: Map<string, ExtensionPackageInfo> = new Map(); // packageName -> info
  private registryDisposers: Array<() => void> = [];

  constructor(registry: ExtensionRegistry, config: ExtensionLoaderConfig) {
    this.registry = registry;
    this.config = {
      packageRoots: config.packageRoots,
      readFile: config.fileSystem.readFile,
      readDirectory: config.fileSystem.readDirectory,
      pathExists: config.fileSystem.pathExists,
      importModule: config.importModule ?? defaultImportModule,
      onInvalidPackage: config.onInvalidPackage ?? (() => {}),
      continueOnError: config.continueOnError ?? true,
      registerOptions: config.registerOptions ?? {},
      hostEnvironment: config.hostEnvironment,
      getHostEnvironment: config.getHostEnvironment,
      onContributionLoaded: config.onContributionLoaded,
      onCapabilityRegistered: config.onCapabilityRegistered,
    };

    if (this.config.onContributionLoaded) {
      const dispose = this.registry.on("extension:registered", (event) => {
        const metadata = this.registry.getContributionMetadata(
          event.extensionId,
        );
        if (metadata) {
          this.config.onContributionLoaded?.(metadata);
        }
      });
      this.registryDisposers.push(dispose);
    }

    if (this.config.onCapabilityRegistered) {
      const dispose = this.registry.on("capability:registered", (event) => {
        this.config.onCapabilityRegistered?.(event as RegistryCapabilityEvent);
      });
      this.registryDisposers.push(dispose);
    }
  }

  /**
   * Discover all extension packages in the search paths and load them.
   *
   * @returns Array of load results
   */
  async discoverAndLoad(): Promise<LoadResult[]> {
    const results: LoadResult[] = [];
    const discovered = await this.discoverPackages();

    for (const packageName of discovered) {
      // eslint-disable-next-line react-doctor/async-await-in-loop -- Registration order is observable; continueOnError=false must stop before loading the next extension.
      const result = await this.loadPackage(packageName);
      results.push(result);

      if (!result.success && !this.config.continueOnError) {
        break;
      }
    }

    return results;
  }

  /**
   * Discover extension packages without loading them.
   *
   * @returns Array of package names that are ragdoll extensions
   */
  async discoverPackages(): Promise<string[]> {
    const packagesByRoot = await Promise.all(
      this.config.packageRoots.map((root) => this.scanDirectory(root)),
    );

    // Deduplicate
    return [...new Set(packagesByRoot.flat())];
  }

  /**
   * Scan a package root according to its explicitly configured layout.
   */
  private async scanDirectory(root: ExtensionPackageRoot): Promise<string[]> {
    if (!(await this.config.pathExists(root.path))) {
      return [];
    }

    const entries = await this.config.readDirectory(root.path);
    if (root.layout === "installed") {
      const packages = await Promise.all(
        entries.map(async (entry) => {
          if (entry.startsWith(".")) return [];
          const packageJson = await this.readPackage(
            this.joinPath(root.path, entry),
          );
          return packageJson?.ragdollExtension ? [packageJson.name] : [];
        }),
      );
      return packages.flat();
    }

    const packages = await Promise.all(
      entries.map(async (entry) => {
        if (entry.startsWith("@")) {
          const scopePath = this.joinPath(root.path, entry);
          const scopeEntries = await this.config.readDirectory(scopePath);
          const scopedPackages = await Promise.all(
            scopeEntries.map(async (scopedPackage) => {
              const packagePath = this.joinPath(scopePath, scopedPackage);
              return (await this.isExtensionPackage(packagePath))
                ? [`${entry}/${scopedPackage}`]
                : [];
            }),
          );
          return scopedPackages.flat();
        }
        const packagePath = this.joinPath(root.path, entry);
        return (await this.isExtensionPackage(packagePath)) ? [entry] : [];
      }),
    );

    return packages.flat();
  }

  private async isExtensionPackage(packagePath: string): Promise<boolean> {
    return Boolean((await this.readPackage(packagePath))?.ragdollExtension);
  }

  /** Null when there is no readable package here. One broken neighbour must not hide the rest. */
  private async readPackage(
    packagePath: string,
  ): Promise<ExtensionPackageJson | null> {
    const packageJsonPath = this.joinPath(packagePath, "package.json");
    try {
      if (!(await this.config.pathExists(packageJsonPath))) return null;
      return parseExtensionPackageJson(
        await this.config.readFile(packageJsonPath),
      );
    } catch (error) {
      this.config.onInvalidPackage(packagePath, error);
      return null;
    }
  }

  /**
   * Load a specific extension package by name.
   *
   * @param packageName - The package name (e.g., "@example/my-extension")
   * @param config - Optional configuration to pass to createExtension()
   */
  async loadPackage(
    packageName: string,
    config?: Record<string, unknown>,
  ): Promise<LoadResult> {
    // Check if already loaded
    if (this.loadedPackages.has(packageName)) {
      return {
        packageName,
        extensionId: this.loadedPackages.get(packageName)!,
        success: true,
        packageInfo: this.packageInfoCache.get(packageName),
      };
    }

    try {
      // Read package.json to get metadata and resolve package path
      const { packageJson, packagePath } =
        await this.readPackageJsonWithPath(packageName);
      if (!packageJson || !packagePath) {
        return {
          packageName,
          extensionId: "",
          success: false,
          error: `Package '${packageName}' not found or invalid`,
        };
      }

      const packageManifest = packageJson.ragdollExtension;
      if (!packageManifest) {
        return {
          packageName,
          extensionId: "",
          success: false,
          error: `Package '${packageName}' is not a Ragdoll extension`,
        };
      }

      const packageInfo = this.extractPackageInfo(
        packageName,
        packagePath,
        packageJson,
      );
      if (!packageInfo) {
        throw new Error(
          `Package '${packageName}' is missing extension metadata.`,
        );
      }
      this.packageInfoCache.set(packageName, packageInfo);

      const fullModulePath = this.joinPath(packagePath, packageManifest.entry);
      const extensionId = packageManifest.id;
      const manifest: ExtensionManifest = {
        id: extensionId,
        name: packageManifest.name,
        version: packageJson.version,
        description: packageManifest.description ?? packageJson.description,
        requiredCapabilities: packageManifest.requiredCapabilities,
        optionalCapabilities: packageManifest.optionalCapabilities,
      };

      // Import the module using the full resolved path
      const moduleExports: unknown = await this.config.importModule(
        fullModulePath,
        manifest,
        packagePath,
      );

      // Extract the extension
      const extension = this.extractExtension(moduleExports, config);

      if (!extension) {
        return {
          packageName,
          extensionId: "",
          success: false,
          error: `Package '${packageName}' must export a createExtension(config?) factory`,
        };
      }

      // Package metadata augments the runtime manifest without exposing host details
      // to the extension implementation.
      const finalExtension = wrapExtensionWithPackageManifest(extension, {
        ...manifest,
        description: manifest.description ?? extension.manifest.description,
      });

      const host = this.resolveHostEnvironment(finalExtension.manifest);
      const baseOptions = this.config.registerOptions ?? {};

      // Register with the registry
      await this.registry.register(finalExtension, {
        ...baseOptions,
        host,
      });

      const contribution = this.registry.getContributionMetadata(extensionId);
      try {
        this.assertDeclaredCapabilities(
          packageName,
          packageManifest.capabilities,
          contribution,
        );
      } catch (error) {
        await this.registry.unregister(extensionId);
        throw error;
      }

      // Track loaded package
      this.loadedPackages.set(packageName, extensionId);

      return {
        packageName,
        extensionId,
        success: true,
        packageInfo,
      };
    } catch (error) {
      return {
        packageName,
        extensionId: "",
        success: false,
        error:
          error instanceof Error
            ? error.message
            : "Unknown error loading package",
      };
    }
  }

  /**
   * Unload a previously loaded package.
   *
   * @param packageName - The package name to unload
   */
  async unloadPackage(packageName: string): Promise<boolean> {
    const extensionId = this.loadedPackages.get(packageName);
    if (!extensionId) {
      return false;
    }

    try {
      return await this.registry.unregister(extensionId);
    } finally {
      if (!this.registry.has(extensionId)) {
        this.loadedPackages.delete(packageName);
      }
    }
  }

  /**
   * Reload a package (unload then load again).
   *
   * @param packageName - The package name to reload
   * @param config - Optional new configuration
   */
  async reloadPackage(
    packageName: string,
    config?: Record<string, unknown>,
  ): Promise<LoadResult> {
    await this.unloadPackage(packageName);
    return this.loadPackage(packageName, config);
  }

  /**
   * Forget cached metadata for a package whose files were replaced or removed,
   * so the next read comes from disk.
   */
  forgetPackage(packageName: string): void {
    if (this.loadedPackages.has(packageName)) {
      throw new Error(`Package '${packageName}' is still loaded`);
    }
    this.packageInfoCache.delete(packageName);
  }

  /**
   * Get list of currently loaded packages.
   */
  getLoadedPackages(): Array<{ packageName: string; extensionId: string }> {
    return Array.from(this.loadedPackages.entries()).map(
      ([packageName, extensionId]) => ({
        packageName,
        extensionId,
      }),
    );
  }

  /**
   * Check if a package is currently loaded.
   */
  isPackageLoaded(packageName: string): boolean {
    return this.loadedPackages.has(packageName);
  }

  /**
   * Get package info for an extension without loading it.
   * Returns configuration requirements (configSchema, oauth, etc.)
   */
  async getPackageInfo(
    packageName: string,
  ): Promise<ExtensionPackageInfo | null> {
    // Check cache first
    if (this.packageInfoCache.has(packageName)) {
      return this.packageInfoCache.get(packageName)!;
    }

    const { packageJson, packagePath } =
      await this.readPackageJsonWithPath(packageName);
    if (!packageJson || !packagePath) {
      return null;
    }

    const info = this.extractPackageInfo(packageName, packagePath, packageJson);
    if (info) {
      this.packageInfoCache.set(packageName, info);
    }
    return info;
  }

  /**
   * Get all cached package info.
   */
  getAllPackageInfo(): ExtensionPackageInfo[] {
    return Array.from(this.packageInfoCache.values());
  }

  /**
   * Get package info for a loaded extension by its ID.
   */
  getPackageInfoById(extensionId: string): ExtensionPackageInfo | undefined {
    for (const info of this.packageInfoCache.values()) {
      if (info.extensionId === extensionId) {
        return info;
      }
    }
    return undefined;
  }

  // ===========================================================================
  // Private Helpers
  // ===========================================================================

  /**
   * Extract package info from package.json
   */
  private extractPackageInfo(
    packageName: string,
    packagePath: string,
    packageJson: ExtensionPackageJson,
  ): ExtensionPackageInfo | null {
    if (packageJson.name !== packageName) {
      throw new Error(
        `Package '${packageName}' contains manifest for '${packageJson.name}'`,
      );
    }
    const descriptor = createExtensionPackageDescriptor(packageJson);
    return descriptor ? { ...descriptor, packagePath } : null;
  }

  /**
   * Read and parse package.json for a package, returning both the parsed JSON and the package path.
   */
  private async readPackageJsonWithPath(packageName: string): Promise<{
    packageJson: ExtensionPackageJson | null;
    packagePath: string | null;
  }> {
    for (const root of this.config.packageRoots) {
      if (root.layout === "packages") {
        const segments = packageName.split("/");
        if (
          segments.length === 0 ||
          segments.some(
            (segment) =>
              segment.length === 0 ||
              segment === "." ||
              segment === ".." ||
              segment.includes("\\") ||
              segment.includes("\0"),
          )
        ) {
          throw new Error(`Invalid package name '${packageName}'.`);
        }
        const packagePath = this.joinPath(root.path, ...segments);
        const packageJsonPath = this.joinPath(packagePath, "package.json");
        if (!(await this.config.pathExists(packageJsonPath))) continue;
        return {
          packageJson: parseExtensionPackageJson(
            await this.config.readFile(packageJsonPath),
          ),
          packagePath,
        };
      }

      for (const entry of await this.config.readDirectory(root.path)) {
        if (entry.startsWith(".")) continue;
        const packagePath = this.joinPath(root.path, entry);
        const packageJson = await this.readPackage(packagePath);
        if (packageJson?.name === packageName) {
          return { packageJson, packagePath };
        }
      }
    }

    return { packageJson: null, packagePath: null };
  }

  private resolveHostEnvironment(
    manifest: ExtensionManifest,
  ): ExtensionHostEnvironment {
    if (this.config.getHostEnvironment) {
      const env = this.config.getHostEnvironment(manifest);
      if (env) {
        return env;
      }
      throw new Error(
        `Host environment resolver did not return a value for extension '${manifest.id}'.`,
      );
    }
    if (this.config.hostEnvironment) {
      return this.config.hostEnvironment;
    }
    throw new Error(
      `No host environment provided for extension '${manifest.id}'. Configure hostEnvironment or getHostEnvironment when creating the loader.`,
    );
  }

  /**
   * Extract a RagdollExtension from module exports.
   */
  private extractExtension(
    exports: unknown,
    config?: Record<string, unknown>,
  ): RagdollExtension | null {
    if (
      !exports ||
      typeof exports !== "object" ||
      !("createExtension" in exports) ||
      typeof exports.createExtension !== "function"
    ) {
      return null;
    }

    const created: unknown = exports.createExtension(config);
    if (
      !created ||
      typeof created !== "object" ||
      !("manifest" in created) ||
      !created.manifest ||
      typeof created.manifest !== "object" ||
      !("activate" in created) ||
      typeof created.activate !== "function"
    ) {
      throw new Error(
        "createExtension(config?) must return a valid RagdollExtension with a manifest and activate().",
      );
    }

    return created as RagdollExtension;
  }

  private assertDeclaredCapabilities(
    packageName: string,
    declared: ExtensionPackageManifest["capabilities"],
    contribution: ExtensionContributionMetadata | undefined,
  ): void {
    if (!declared || !contribution) return;

    const mismatch = capabilityMismatch(declared, contribution);
    if (mismatch) {
      throw new Error(
        `Package '${packageName}' capability manifest does not match its runtime contribution (${mismatch}).`,
      );
    }
  }

  dispose(): void {
    for (const dispose of this.registryDisposers) {
      dispose();
    }
    this.registryDisposers = [];
  }

  /**
   * Join path segments (simple cross-platform implementation).
   */
  private joinPath(...segments: string[]): string {
    const joined = segments.join("/").replaceAll("\\", "/");
    const prefix = joined.startsWith("/") ? "/" : "";
    const normalized: string[] = [];

    for (const segment of joined.split("/")) {
      if (!segment || segment === ".") {
        continue;
      }
      if (
        segment === ".." &&
        normalized.length > 0 &&
        normalized.at(-1) !== ".."
      ) {
        normalized.pop();
        continue;
      }
      normalized.push(segment);
    }

    return `${prefix}${normalized.join("/")}`;
  }
}

// =============================================================================
// Factory Function
// =============================================================================

/**
 * Create an extension loader.
 *
 * @example
 * ```ts
 * const loader = createLoader(registry, {
 *   packageRoots: [{ path: extensionsDirectory, layout: "installed" }],
 *   fileSystem: hostFileSystem,
 *   hostEnvironment,
 * });
 *
 * await loader.discoverAndLoad();
 * ```
 */
export function createLoader(
  registry: ExtensionRegistry,
  config: ExtensionLoaderConfig,
): ExtensionLoader {
  return new ExtensionLoader(registry, config);
}
