import { randomUUID } from "node:crypto";
import { mkdir, open, rename, unlink } from "node:fs/promises";
import { dirname } from "node:path";

/** Replace a private file atomically; establish permissions before committing. */
export async function writePrivateFile(
  filePath: string,
  contents: string | Uint8Array,
): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.${randomUUID()}.tmp`;
  let committed = false;
  try {
    const file = await open(temporaryPath, "wx", 0o600);
    try {
      if (typeof contents === "string") {
        await file.writeFile(contents, "utf8");
      } else {
        await file.writeFile(contents);
      }
      // Without this a power cut can leave the new name on an empty file.
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temporaryPath, filePath);
    committed = true;
  } finally {
    if (!committed) await unlink(temporaryPath).catch(() => undefined);
  }
}
