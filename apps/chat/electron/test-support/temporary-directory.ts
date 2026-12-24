import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function makeTemporaryDirectory(name: string): Promise<string> {
  return mkdtemp(join(tmpdir(), `${name}-`));
}

export async function removeDirectory(path: string): Promise<void> {
  await rm(path, { recursive: true, force: true });
}

/** Names of the files and folders directly inside a folder, in order. */
export async function listDirectory(path: string): Promise<string[]> {
  return (await readdir(path)).sort();
}
