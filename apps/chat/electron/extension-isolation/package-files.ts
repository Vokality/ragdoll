import { realpath, stat } from "node:fs/promises";
import { join, sep } from "node:path";

/** Follows links first, so none of them leads out of the package. */
export async function findPackageFile(
  packagePath: string,
  name: string,
): Promise<string> {
  const [root, path] = await Promise.all([
    realpath(packagePath),
    realpath(join(packagePath, name)),
  ]);
  if (!path.startsWith(root + sep) || !(await stat(path)).isFile())
    throw new Error("Not found");
  return path;
}
