import { $, Glob } from "bun";

const parent = (Bun.env.TMPDIR ?? Bun.env.TEMP ?? "/tmp").replace(/[/\\]$/, "");

export async function makeTemporaryDirectory(name: string): Promise<string> {
  const path = `${parent}/${name}-${crypto.randomUUID()}`;
  await $`mkdir -p ${path}`.quiet();
  return path;
}

export async function removeDirectory(path: string): Promise<void> {
  await $`rm -rf ${path}`.quiet();
}

/** Names of the files and folders directly inside a folder, in order. */
export async function listDirectory(path: string): Promise<string[]> {
  const names = await Array.fromAsync(
    new Glob("*").scan({ cwd: path, onlyFiles: false, dot: true }),
  );
  return names.sort();
}
