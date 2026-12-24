import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ExtensionHostCapability } from "@vokality/ragdoll-extensions";

export interface TestPackage {
  id: string;
  capabilities?: string[];
  hostCapabilities?: ExtensionHostCapability[];
  /**
   * Statements inside `activate(host)` that return a contribution. They can
   * call `tool(name, handler, extra?)`.
   */
  activate: string;
  /** Statements that run while the module loads. */
  before?: string;
}

/** Writes an installed package whose code really runs apart from the app. */
export async function writeTestPackage(
  root: string,
  {
    id,
    capabilities = ["tools"],
    hostCapabilities = [],
    activate,
    before = "",
  }: TestPackage,
): Promise<void> {
  const path = join(root, id);
  await mkdir(path, { recursive: true });
  const manifest = {
    id,
    name: id,
    requiredCapabilities: hostCapabilities,
    optionalCapabilities: [],
  };
  await writeFile(
    join(path, "package.json"),
    JSON.stringify({
      name: id,
      version: "1.0.0",
      type: "module",
      ragdollExtension: {
        ...manifest,
        entry: "./index.js",
        canDisable: true,
        capabilities,
      },
    }),
  );
  await writeFile(
    join(path, "index.js"),
    `${before}
    const tool = (name, handler, extra = {}) => ({
      definition: { type: "function", function: { name, description: name, parameters: { type: "object", properties: {} } } },
      handler,
      ...extra,
    });
    export const createExtension = () => ({
      manifest: ${JSON.stringify({ ...manifest, version: "1.0.0" })},
      async activate(host) { ${activate} },
    });`,
  );
}
