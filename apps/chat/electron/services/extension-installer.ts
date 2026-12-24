import {
  firstPartyRepository,
  isFirstPartyId,
} from "../../shared/first-party.js";
import { downloadUrl } from "../../shared/marketplace.js";
import type {
  MarketplaceExtension,
  MarketplaceSelection,
} from "../../shared/extensions.js";
import type { ExtensionCatalog } from "./extension-catalog.js";
import type {
  InstallResult,
  InstalledExtension,
  UpdateCheckResult,
} from "../../shared/extensions.js";
import type { OperationResult } from "../../shared/operation.js";
import {
  access,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  lstat,
  rename,
  rm,
} from "node:fs/promises";
import { join } from "node:path";
import { valid as validSemver, compare as compareSemver } from "semver";
import { parseExtensionPackageJson } from "@vokality/ragdoll-extensions/loader";
import { InstalledExtensionRepository } from "../infrastructure/installed-extension-repository.js";
import { ExtensionArchiveService } from "./extension-archive-service.js";
import { GitHubReleaseService } from "./github-release-service.js";
import type { ServiceLogger } from "./service-logger.js";

export interface ExtensionInstallerConfig {
  extensionsPath: string;
  repository: Pick<
    InstalledExtensionRepository,
    "delete" | "get" | "list" | "set"
  >;
  catalog: Pick<ExtensionCatalog, "list">;
  releases: Pick<GitHubReleaseService, "resolve">;
  archives: Pick<ExtensionArchiveService, "downloadAndExtract">;
  /** Extension ids owned by the host's built-in extensions. */
  reservedExtensionIds: readonly string[];
  createId(): string;
  now(): number;
  logger: ServiceLogger;
}

// Extensions persist their data beside the package, so an update has to carry
// it into the replacement directory.
const EXTENSION_STORAGE_FILE = "storage.json";
/** Where an update keeps the version it replaces, inside its own folder. */
const SAVED_PACKAGE = "package";

/** Null when there is no complete extension package at this path. */
async function readPackage(
  path: string,
): Promise<{ id: string; version: string | null } | null> {
  try {
    const { version, ragdollExtension } = parseExtensionPackageJson(
      await readFile(join(path, "package.json"), "utf8"),
    );
    return ragdollExtension
      ? { id: ragdollExtension.id, version: validSemver(version) }
      : null;
  } catch {
    return null;
  }
}

export interface PreparedExtensionUpdate {
  result: Extract<InstallResult, { success: true }>;
  commit(): Promise<void>;
  rollback(): Promise<void>;
}

type InstallTarget =
  | { kind: "install" }
  | {
      kind: "update";
      extensionId: string;
      /** The last step before the files are replaced. */
      beforeReplacing(): Promise<void>;
    };
type InstallSource =
  | { kind: "direct"; url: string }
  | { kind: "marketplace"; selection: MarketplaceSelection };
export class ExtensionInstaller {
  // Installs and uninstalls check, move, and register in several steps; two at
  // once can each pass the checks and then destroy the other's directory.
  private operations = Promise.resolve();

  constructor(private readonly config: ExtensionInstallerConfig) {}

  /**
   * Finishes or undoes what was under way when Lumen last stopped. Run it
   * before extensions load, because a leftover copy has the same id.
   */
  recoverInterrupted(): Promise<void> {
    return this.enqueue(async () => {
      const { extensionsPath, repository } = this.config;
      for (const name of await readdir(extensionsPath)) {
        const path = join(extensionsPath, name);
        if (name.startsWith(".update-")) {
          // eslint-disable-next-line react-doctor/async-await-in-loop -- Two leftovers can belong to one extension, so settle them in turn.
          await this.settleUpdate(path);
          continue;
        }
        if (name.startsWith(".install-")) {
          await this.removeGarbage(path);
          continue;
        }
        const [, id, kind] = /^(.+)\.(backup|uninstall)-/.exec(name) ?? [];
        if (!id) continue;
        const missing = !(await this.pathExists(join(extensionsPath, id)));
        const wanted = kind === "backup" || (await repository.get(id));
        if (missing && wanted) await rename(path, join(extensionsPath, id));
        else await this.removeGarbage(path);
      }
    });
  }

  /**
   * The registry says which version belongs in place. An update that stopped
   * halfway, or could not be undone, may have left that version only here.
   */
  private async settleUpdate(root: string): Promise<void> {
    const saved = await readPackage(join(root, SAVED_PACKAGE));
    if (saved) {
      const extension = await this.config.repository.get(saved.id);
      if (
        extension?.version === saved.version &&
        (await readPackage(extension.path))?.version !== saved.version
      )
        await this.putBack(root, extension.path);
    }
    await this.removeGarbage(root);
  }

  /** Each step is a rename, so a complete copy exists however far this gets. */
  private async putBack(root: string, path: string): Promise<void> {
    const saved = join(root, SAVED_PACKAGE);
    if (!(await this.pathExists(saved))) return;
    if (await this.pathExists(path))
      await rename(path, join(root, `replaced-${this.config.createId()}`));
    await rename(saved, path);
  }

  installFromGitHub(sourceUrl: string): Promise<InstallResult> {
    return this.installPackage(
      { kind: "direct", url: sourceUrl },
      { kind: "install" },
    );
  }

  getMarketplace() {
    return this.config.catalog.list();
  }

  installFromMarketplace(
    selection: MarketplaceSelection,
  ): Promise<InstallResult> {
    return this.installPackage(
      { kind: "marketplace", selection },
      { kind: "install" },
    );
  }

  private installPackage(
    source: InstallSource,
    target: InstallTarget,
  ): Promise<InstallResult> {
    return this.enqueue(() => this.installPackageNow(source, target));
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.operations.then(operation, operation);
    this.operations = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  // Resolve again at install time. The renderer can select a reviewed
  // digest, but cannot supply a download URL or override the manifest.
  private async resolveSource(source: InstallSource) {
    if (source.kind === "direct")
      return { release: await this.config.releases.resolve(source.url) };
    const { id, sha256 } = source.selection;
    const listing = (await this.getMarketplace()).find(
      (item) => item.id === id && item.sha256 === sha256,
    );
    if (!listing?.compatible)
      throw new Error(
        "This release changed or is incompatible. Refresh the marketplace and review it again.",
      );
    return {
      listing,
      release: {
        tag: listing.version,
        repoUrl: "https://github.com/" + listing.repository,
        downloadUrl: downloadUrl(listing),
        sha256,
      },
    };
  }

  private async installPackageNow(
    source: InstallSource,
    target: InstallTarget,
  ): Promise<InstallResult> {
    let temporaryPath: string | null = null;
    try {
      const { release, listing } = await this.resolveSource(source);
      const releaseVersion = this.parseVersion(release.tag);
      await mkdir(this.config.extensionsPath, { recursive: true });
      temporaryPath = await mkdtemp(
        join(this.config.extensionsPath, ".install-"),
      );
      const extractedPath = join(temporaryPath, "package");
      await this.config.archives.downloadAndExtract(
        release.downloadUrl,
        join(temporaryPath, "extension.tar.gz"),
        extractedPath,
        release.sha256,
      );

      const manifest = parseExtensionPackageJson(
        await readFile(join(extractedPath, "package.json"), "utf8"),
      );
      const metadata = manifest.ragdollExtension;
      if (!metadata) throw new Error("That download isn’t a Lumen extension.");
      if (
        isFirstPartyId(metadata.id) &&
        (listing?.repository !== firstPartyRepository ||
          manifest.name !== "@vokality/ragdoll-extension-" + metadata.id ||
          listing.asset !== "ragdoll-" + metadata.id + ".tar.gz")
      )
        throw new Error(
          "Install this extension from Discover in the extension library.",
        );
      if (
        listing &&
        (metadata.id !== listing.id ||
          metadata.name !== listing.name ||
          !metadata.canDisable ||
          !sameNames(metadata.capabilities, listing.capabilities) ||
          !sameNames(
            metadata.requiredCapabilities,
            listing.requiredCapabilities,
          ) ||
          !sameNames(
            metadata.optionalCapabilities,
            listing.optionalCapabilities,
          ))
      ) {
        throw new Error(
          "This extension doesn’t match its marketplace listing, so Lumen didn’t install it.",
        );
      }
      if (this.config.reservedExtensionIds.includes(metadata.id)) {
        throw new Error("That extension is already built into Lumen.");
      }
      if (target.kind === "update" && metadata.id !== target.extensionId) {
        throw new Error(
          "That update is for a different extension, so Lumen didn’t install it.",
        );
      }
      const packageVersion = this.parseVersion(manifest.version);
      if (packageVersion !== releaseVersion) {
        throw new Error(
          `This release is labelled ${releaseVersion} but contains version ${packageVersion}, so Lumen didn’t install it.`,
        );
      }

      const finalPath = join(this.config.extensionsPath, metadata.id);
      const existing = await this.config.repository.get(metadata.id);
      if (
        target.kind === "update" &&
        (!existing ||
          existing.repoUrl !== release.repoUrl ||
          Boolean(existing.marketplaceDigest) !== Boolean(listing) ||
          compareSemver(packageVersion, existing.version) <= 0)
      )
        throw new Error(
          "An update has to come from the same place and be newer than the version you have.",
        );
      if (existing && target.kind === "install") {
        throw new Error(
          "That extension is already installed. Look for a newer version under Updates.",
        );
      }
      // The former built-ins wrote storage.json in this directory. Only
      // migrate that exact layout, never replace an unregistered package.
      const previous = !!existing || (await this.pathExists(finalPath));
      if (previous && !existing) {
        if (
          !isFirstPartyId(metadata.id) ||
          !(await lstat(finalPath)).isDirectory() ||
          !(await readdir(finalPath, { withFileTypes: true })).every(
            (file) => file.isFile() && file.name === EXTENSION_STORAGE_FILE,
          )
        )
          throw new Error(
            `Lumen didn’t create the folder at ${finalPath}, so it won’t replace it. Move the folder, then try again.`,
          );
      }
      if (target.kind === "update") await target.beforeReplacing();
      const backupPath = `${finalPath}.backup-${this.config.createId()}`;
      const storedData = join(finalPath, EXTENSION_STORAGE_FILE);
      // Before the swap, so a new package is never in place without its data.
      if (previous && (await this.pathExists(storedData)))
        await cp(storedData, join(extractedPath, EXTENSION_STORAGE_FILE));
      if (previous) await rename(finalPath, backupPath);

      let moved = false;
      try {
        await rename(extractedPath, finalPath);
        moved = true;
        await this.config.repository.set({
          id: metadata.id,
          name: metadata.name,
          version: packageVersion,
          description: metadata.description ?? manifest.description ?? "",
          path: finalPath,
          repoUrl: release.repoUrl,
          marketplaceDigest: listing?.sha256,
          installedAt: new Date(this.config.now()).toISOString(),
        });
      } catch (error) {
        // Only remove what this install put there.
        if (moved) await rm(finalPath, { recursive: true, force: true });
        if (previous) await rename(backupPath, finalPath);
        throw error;
      }
      if (previous) await this.removeGarbage(backupPath);

      return {
        success: true,
        extensionId: metadata.id,
        name: metadata.name,
        version: packageVersion,
      };
    } catch (error) {
      return { success: false, error: describeFailure(error) };
    } finally {
      if (temporaryPath) {
        await rm(temporaryPath, { recursive: true, force: true }).catch(
          (error) => {
            this.config.logger.error(
              "Failed to remove extension install directory",
              {
                error: error instanceof Error ? error.message : String(error),
              },
            );
          },
        );
      }
    }
  }

  uninstall(extensionId: string): Promise<OperationResult> {
    return this.enqueue(async () => {
      const extension = await this.config.repository.get(extensionId);
      if (!extension) return { success: false, error: "Extension not found" };
      const backupPath = `${extension.path}.uninstall-${this.config.createId()}`;
      // A directory that is already gone still leaves a registry entry to
      // remove; otherwise the extension can be neither removed nor reinstalled.
      const present = await this.pathExists(extension.path);
      if (present) await rename(extension.path, backupPath);
      try {
        await this.config.repository.delete(extensionId);
      } catch (error) {
        if (present) await rename(backupPath, extension.path);
        throw error;
      }
      if (present) await this.removeGarbage(backupPath);
      return { success: true };
    });
  }

  getInstalledExtensions(): Promise<InstalledExtension[]> {
    return this.config.repository.list();
  }

  async checkForUpdates(): Promise<UpdateCheckResult[]> {
    const extensions = await this.config.repository.list();
    const catalog = extensions.some((item) => item.marketplaceDigest)
      ? this.getMarketplace()
      : undefined;
    return Promise.all(
      extensions.map(async (extension): Promise<UpdateCheckResult> => {
        const base = {
          extensionId: extension.id,
          currentVersion: extension.version,
          repoUrl: extension.repoUrl,
        };
        try {
          let listing: MarketplaceExtension | undefined;
          let latestVersion: string;
          if (extension.marketplaceDigest) {
            listing = (await catalog)?.find(
              (item) =>
                item.id === extension.id &&
                "https://github.com/" + item.repository === extension.repoUrl,
            );
            if (!listing)
              return {
                ...base,
                hasUpdate: false,
                error: "No longer listed in the marketplace.",
              };
            if (!listing.compatible)
              return {
                ...base,
                hasUpdate: false,
                error:
                  "Requires Lumen " + listing.minLumenVersion + " or later.",
              };
            latestVersion = listing.version;
          } else {
            const release = await this.config.releases.resolve(
              extension.repoUrl,
            );
            latestVersion = this.parseVersion(release.tag);
          }
          return {
            ...base,
            listing,
            latestVersion,
            hasUpdate: compareSemver(latestVersion, extension.version) > 0,
          };
        } catch {
          return {
            ...base,
            hasUpdate: false,
            error: "Couldn’t check this extension. Try again.",
          };
        }
      }),
    );
  }

  /**
   * Replaces an extension, and keeps the old version until the update settles.
   * `stopExtension` runs once the new version is downloaded and checked, so the
   * extension keeps working until then.
   */
  async prepareUpdate(
    extensionId: string,
    stopExtension: () => Promise<void>,
    digest?: string,
  ): Promise<
    PreparedExtensionUpdate | Extract<InstallResult, { success: false }>
  > {
    const extension = await this.config.repository.get(extensionId);
    if (!extension) return { success: false, error: "Extension not found" };
    const snapshotRoot = await mkdtemp(
      join(this.config.extensionsPath, ".update-"),
    );
    const snapshotPath = join(snapshotRoot, SAVED_PACKAGE);
    let result: InstallResult;
    try {
      if (extension.marketplaceDigest && !digest)
        throw new Error("Check for updates first, then try again.");
      const source: InstallSource =
        extension.marketplaceDigest && digest
          ? {
              kind: "marketplace",
              selection: { id: extensionId, sha256: digest },
            }
          : { kind: "direct", url: extension.repoUrl };
      result = await this.installPackage(source, {
        kind: "update",
        extensionId,
        beforeReplacing: async () => {
          await stopExtension();
          await cp(extension.path, snapshotPath, { recursive: true });
        },
      });
    } catch (error) {
      await this.removeGarbage(snapshotRoot);
      throw error;
    }
    if (!result.success) {
      await this.removeGarbage(snapshotRoot);
      return result;
    }
    let state: "pending" | "settling" | "settled" = "pending";
    return {
      result,
      commit: async () => {
        if (state !== "pending")
          throw new Error(
            "Extension update transaction is settled or settling",
          );
        state = "settled";
        await this.removeGarbage(snapshotRoot);
      },
      rollback: async () => {
        if (state !== "pending")
          throw new Error(
            "Extension update transaction is settled or settling",
          );
        state = "settling";
        try {
          // First, so the next start can finish this if the files cannot move.
          await this.config.repository.set(extension);
          await this.putBack(snapshotRoot, extension.path);
          state = "settled";
        } catch (error) {
          state = "pending";
          throw error;
        }
        await this.removeGarbage(snapshotRoot);
      },
    };
  }

  private async removeGarbage(path: string): Promise<void> {
    try {
      await rm(path, { recursive: true, force: true });
    } catch (error) {
      this.config.logger.error("Failed to remove obsolete extension files", {
        path,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private parseVersion(value: string): string {
    const normalized = value.startsWith("v") ? value.slice(1) : value;
    const version = validSemver(normalized);
    if (!version) throw new Error(`Invalid semantic version: ${value}`);
    return version;
  }

  private async pathExists(path: string): Promise<boolean> {
    try {
      await access(path);
      return true;
    } catch (error) {
      if (error instanceof Error && Reflect.get(error, "code") === "ENOENT") {
        return false;
      }
      throw error;
    }
  }
}

/** Fetch reports a lost connection as a TypeError with the reason as its cause. */
function describeFailure(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const unreachable =
    error.name === "TimeoutError" ||
    (error instanceof TypeError && error.cause !== undefined);
  return unreachable
    ? "Lumen couldn’t reach GitHub, or the download stopped. Check your internet connection, then try again."
    : error.message;
}

function sameNames(actual: readonly string[], expected: readonly string[]) {
  return (
    actual.length === expected.length &&
    actual.every((value) => expected.includes(value))
  );
}
