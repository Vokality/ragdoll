import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { firstPartyRepository } from "../../shared/first-party.js";
import { downloadUrl } from "../../shared/marketplace.js";
import type { InstalledExtensionRepository } from "../infrastructure/installed-extension-repository.js";
import { ExtensionCatalog } from "./extension-catalog.js";
import { ExtensionArchiveService } from "./extension-archive-service.js";
import {
  ExtensionInstaller,
  type ExtensionInstallerConfig,
} from "./extension-installer.js";

/** Offline bootstrap uses the same signature, archive and manifest checks as
 * Discover. A newer installed version or a user removal always wins. */
export async function installMarketplaceDefaults(
  config: ExtensionInstallerConfig & {
    repository: InstalledExtensionRepository;
  },
  directory: string,
  version: string,
) {
  const pending = await config.repository.pendingDefaults();
  if (!pending.length) return;
  const catalog = new ExtensionCatalog(
    version,
    async () => new Response(await readFile(join(directory, "catalog.json"))),
  );
  const listings = await catalog.list();
  const archives = new ExtensionArchiveService(async (url) => {
    const item = listings.find((entry) => downloadUrl(entry) === url);
    if (!item || item.repository !== firstPartyRepository)
      throw new Error("Unknown preinstalled extension");
    return new Response(await readFile(join(directory, item.asset)));
  });
  const installer = new ExtensionInstaller({
    ...config,
    catalog: { list: async () => listings },
    archives,
  });
  for (const id of pending) {
    const listing = listings.find((item) => item.id === id);
    if (!listing) throw new Error("Missing default listing: " + id);
    // eslint-disable-next-line react-doctor/async-await-in-loop -- Archive swaps and registry writes run through one installer queue.
    const result = await installer.installFromMarketplace({
      id,
      sha256: listing.sha256,
    });
    if (!result.success)
      config.logger.error("Could not preinstall " + id, {
        error: result.error,
      });
  }
}
