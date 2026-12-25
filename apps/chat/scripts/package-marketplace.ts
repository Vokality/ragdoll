import { mkdir, rm, mkdtemp, copyFile, writeFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { create } from "tar";
import { parseExtensionPackageJson } from "@vokality/ragdoll-extensions/loader";
import { firstPartyIds, type FirstPartyId } from "../shared/first-party";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
export async function packExtension(id: FirstPartyId, output: string) {
  const dir = join(root, "packages", "ragdoll-extension-" + id);
  const {
    name,
    version,
    ragdollExtension: manifest,
  } = parseExtensionPackageJson(
    await Bun.file(join(dir, "package.json")).text(),
  );
  if (
    !manifest ||
    manifest.id !== id ||
    !manifest.canDisable ||
    name !== "@vokality/ragdoll-extension-" + id
  )
    throw new Error("Invalid marketplace package " + id);
  const cwd = await mkdtemp(join(tmpdir(), "lumen-pack-"));
  try {
    const pkg = join(cwd, "package");
    await mkdir(pkg);
    const result = await Bun.build({
      entrypoints: [join(dir, manifest.entry)],
      target: "node",
      format: "esm",
      minify: true,
      packages: "bundle",
    });
    const [bundle] = result.outputs;
    if (!result.success || result.outputs.length !== 1 || !bundle)
      throw new AggregateError(result.logs, "Could not bundle " + id);
    await writeFile(join(pkg, "index.js"), await bundle.text());
    await writeFile(
      join(pkg, "package.json"),
      JSON.stringify(
        {
          name,
          version,
          type: "module",
          license: "MIT",
          ragdollExtension: { ...manifest, entry: "./index.js" },
        },
        null,
        2,
      ),
    );
    await copyFile(join(root, "LICENSE"), join(pkg, "LICENSE"));
    const asset = "ragdoll-" + id + ".tar.gz";
    await mkdir(output, { recursive: true });
    const file = join(output, asset);
    await create({ cwd, file, gzip: true, noMtime: true, portable: true }, [
      "package/LICENSE",
      "package/index.js",
      "package/package.json",
    ]);
    return { id, version, asset };
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

export async function packageMarketplace(output: string) {
  await Promise.all(firstPartyIds.map((id) => packExtension(id, output)));
}
if (import.meta.main)
  await packageMarketplace(join(root, "apps/chat/dist/marketplace"));
