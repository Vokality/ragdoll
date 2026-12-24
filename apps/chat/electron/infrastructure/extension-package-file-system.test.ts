import { afterEach, expect, it } from "bun:test";
import {
  makeTemporaryDirectory,
  removeDirectory,
} from "../test-support/temporary-directory.js";
import { createExtensionPackageFileSystem } from "./extension-package-file-system.js";

const roots: string[] = [];
afterEach(() => Promise.all(roots.splice(0).map(removeDirectory)));

it("lists packages in the same order every time", async () => {
  const root = await makeTemporaryDirectory("lumen-packages");
  roots.push(root);
  const names = ["weather", "canvas", "habits", "garden"];
  for (const name of names)
    await Bun.write(`${root}/${name}/package.json`, "{}");
  expect(await createExtensionPackageFileSystem().readDirectory(root)).toEqual([
    "canvas",
    "garden",
    "habits",
    "weather",
  ]);
});

it("finds no package in a missing folder or inside a stray file", async () => {
  const root = await makeTemporaryDirectory("lumen-packages");
  roots.push(root);
  await Bun.write(`${root}/notes.txt`, "not a package");
  const { pathExists } = createExtensionPackageFileSystem();
  expect(await pathExists(`${root}/notes.txt`)).toBe(true);
  expect(await pathExists(`${root}/missing/package.json`)).toBe(false);
  expect(await pathExists(`${root}/notes.txt/package.json`)).toBe(false);
});
