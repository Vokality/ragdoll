import { access, readFile, readdir } from "node:fs/promises";
import type { ExtensionLoaderConfig } from "@vokality/ragdoll-extensions/loader";

export function createExtensionPackageFileSystem(): ExtensionLoaderConfig["fileSystem"] {
  return {
    readFile: (filePath) => readFile(filePath, "utf8"),
    // The file system lists names in any order, and cards appear in this one.
    readDirectory: async (directoryPath) =>
      (await readdir(directoryPath)).sort(),
    pathExists: async (candidatePath) => {
      try {
        await access(candidatePath);
        return true;
      } catch (error) {
        // The second one means that a parent is a file, not a folder.
        if (
          error instanceof Error &&
          ["ENOENT", "ENOTDIR"].includes(Reflect.get(error, "code"))
        ) {
          return false;
        }
        throw error;
      }
    },
  };
}
